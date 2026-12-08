//! Short-lived, pixel-only Board morph across monitors.
//!
//! Main's WebView HWND stays at its restored size. Resizing that HWND clipped
//! its DirectComposition content on real Windows even with a fitted child
//! raster (PA350/PA351). This separate GDI popup owns no WebView, input, or
//! timer state and exists only while the prepared Focus host takes over.

use crate::error::{CommandError, CommandResult};
use crate::windows::PhysicalRect;

#[cfg(windows)]
mod native {
    use super::{CommandError, CommandResult, PhysicalRect};
    use std::{
        ffi::c_void,
        ptr,
        sync::{
            atomic::{AtomicU8, Ordering},
            mpsc, Arc,
        },
        time::Duration,
    };

    type Handle = *mut c_void;
    const CLASS: &str = "NarroBoardFocusPixels";
    const WM_PAINT: u32 = 0x000f;
    const WM_ERASEBKGND: u32 = 0x0014;
    const WM_NCHITTEST: u32 = 0x0084;
    const WM_NCDESTROY: u32 = 0x0082;
    const WM_TIMER: u32 = 0x0113;
    const USER_DATA: i32 = -21;
    const GWL_EXSTYLE: i32 = -20;
    const WS_EX_TOPMOST: u32 = 0x00000008;
    const BOARD_RASTER_EX_STYLE: u32 = 0x08000080 | WS_EX_TOPMOST;
    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_SHOWWINDOW: u32 = 0x0040;

    #[repr(C)]
    #[derive(Default)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    #[repr(C)]
    struct Paint {
        dc: Handle,
        erase: i32,
        rect: Rect,
        restore: i32,
        update: i32,
        reserved: [u8; 32],
    }
    #[repr(C)]
    struct WindowClass {
        style: u32,
        procedure: unsafe extern "system" fn(Handle, u32, usize, isize) -> isize,
        class_extra: i32,
        window_extra: i32,
        instance: Handle,
        icon: Handle,
        cursor: Handle,
        background: Handle,
        menu: *const u16,
        name: *const u16,
    }
    #[repr(C)]
    struct BitmapInfo {
        size: u32,
        width: i32,
        height: i32,
        planes: u16,
        bits: u16,
        compression: u32,
        image_size: u32,
        x_pels: i32,
        y_pels: i32,
        colors_used: u32,
        colors_important: u32,
    }
    struct Pixels {
        bgra: Vec<u8>,
        width: i32,
        height: i32,
        painted: bool,
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn RegisterClassW(class: *const WindowClass) -> u16;
        fn CreateWindowExW(
            ex: u32,
            class: *const u16,
            title: *const u16,
            style: u32,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            owner: Handle,
            menu: Handle,
            instance: Handle,
            parameter: Handle,
        ) -> Handle;
        fn DefWindowProcW(hwnd: Handle, message: u32, w: usize, l: isize) -> isize;
        fn DestroyWindow(hwnd: Handle) -> i32;
        fn IsWindow(hwnd: Handle) -> i32;
        fn IsWindowVisible(hwnd: Handle) -> i32;
        #[cfg(any(test, feature = "physical-observability"))]
        fn GetForegroundWindow() -> Handle;
        #[cfg(any(test, feature = "physical-observability"))]
        fn GetWindow(hwnd: Handle, command: u32) -> Handle;
        fn SetWindowLongPtrW(hwnd: Handle, index: i32, value: isize) -> isize;
        fn GetWindowLongPtrW(hwnd: Handle, index: i32) -> isize;
        fn SetWindowPos(
            hwnd: Handle,
            after: Handle,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            flags: u32,
        ) -> i32;
        fn SetTimer(hwnd: Handle, id: usize, ms: u32, callback: Handle) -> usize;
        fn KillTimer(hwnd: Handle, id: usize) -> i32;
        fn BeginPaint(hwnd: Handle, paint: *mut Paint) -> Handle;
        fn EndPaint(hwnd: Handle, paint: *const Paint) -> i32;
        fn InvalidateRect(hwnd: Handle, rect: *const Rect, erase: i32) -> i32;
        fn UpdateWindow(hwnd: Handle) -> i32;
    }
    #[link(name = "gdi32")]
    unsafe extern "system" {
        fn GdiFlush() -> i32;
        fn StretchDIBits(
            dc: Handle,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            sx: i32,
            sy: i32,
            source_width: i32,
            source_height: i32,
            bits: *const c_void,
            info: *const BitmapInfo,
            usage: u32,
            rop: u32,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetModuleHandleW(name: *const u16) -> Handle;
        fn GetCurrentThreadId() -> u32;
        fn GetLastError() -> u32;
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetWindowThreadProcessId(hwnd: Handle, pid: *mut u32) -> u32;
        fn GetClientRect(hwnd: Handle, rect: *mut Rect) -> i32;
    }
    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmFlush() -> i32;
        fn DwmSetWindowAttribute(
            hwnd: Handle,
            attribute: u32,
            value: *const c_void,
            size: u32,
        ) -> i32;
    }

    // HWNDs only: the adjacent window may be hidden or outside the popup.
    // These samples describe stacking, not actual composed pixels.
    #[cfg(feature = "physical-observability")]
    fn popup_stack_sample(popup: Handle) -> serde_json::Value {
        const GW_HWNDPREV: u32 = 3;
        serde_json::json!({
            "foregroundHwnd": unsafe { GetForegroundWindow() } as usize,
            "immediatelyAboveHwnd": unsafe { GetWindow(popup, GW_HWNDPREV) } as usize,
            "popupTopmost": popup_is_topmost(popup),
        })
    }

    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(Some(0)).collect()
    }
    fn failure(action: &str) -> CommandError {
        CommandError::new(
            "FOCUS_ENTRY_RASTER_FAILED",
            format!("{action}: Win32 {}", unsafe { GetLastError() }),
        )
    }
    fn dimensions(rect: PhysicalRect) -> CommandResult<(i32, i32)> {
        let width = i32::try_from(rect.size.width)
            .map_err(|_| CommandError::new("FOCUS_ENTRY_RASTER_FAILED", "raster width overflow"))?;
        let height = i32::try_from(rect.size.height).map_err(|_| {
            CommandError::new("FOCUS_ENTRY_RASTER_FAILED", "raster height overflow")
        })?;
        if width <= 0 || height <= 0 {
            return Err(CommandError::new(
                "FOCUS_ENTRY_RASTER_FAILED",
                "empty raster rect",
            ));
        }
        Ok((width, height))
    }

    unsafe extern "system" fn procedure(hwnd: Handle, message: u32, w: usize, l: isize) -> isize {
        let pointer = GetWindowLongPtrW(hwnd, USER_DATA) as *mut Pixels;
        match message {
            WM_ERASEBKGND => 1,
            WM_NCHITTEST => -1, // input passes through to the real desktop
            WM_PAINT if !pointer.is_null() => {
                let mut paint: Paint = std::mem::zeroed();
                let dc = BeginPaint(hwnd, &mut paint);
                let mut area = Rect::default();
                if !dc.is_null() && GetClientRect(hwnd, &mut area) != 0 {
                    let pixels = &mut *pointer;
                    let info = BitmapInfo {
                        size: 40,
                        width: pixels.width,
                        height: -pixels.height,
                        planes: 1,
                        bits: 32,
                        compression: 0,
                        image_size: pixels.bgra.len() as u32,
                        x_pels: 0,
                        y_pels: 0,
                        colors_used: 0,
                        colors_important: 0,
                    };
                    let copied = StretchDIBits(
                        dc,
                        0,
                        0,
                        area.right,
                        area.bottom,
                        0,
                        0,
                        pixels.width,
                        pixels.height,
                        pixels.bgra.as_ptr().cast(),
                        &info,
                        0,
                        0x00cc0020,
                    );
                    pixels.painted = copied > 0;
                }
                EndPaint(hwnd, &paint);
                0
            }
            WM_TIMER if w == 1 => {
                KillTimer(hwnd, 1);
                DestroyWindow(hwnd);
                0
            }
            WM_NCDESTROY => {
                SetWindowLongPtrW(hwnd, USER_DATA, 0);
                if !pointer.is_null() {
                    drop(Box::from_raw(pointer));
                }
                DefWindowProcW(hwnd, message, w, l)
            }
            _ => DefWindowProcW(hwnd, message, w, l),
        }
    }

    // A timed-out caller must not leave a queued GUI operation that can later
    // create or move an unowned desktop popup after the transition has failed.
    // Once a callback starts, its effects cannot safely be cancelled mid-call.
    #[derive(Default)]
    struct UiDispatchPermit(AtomicU8);

    impl UiDispatchPermit {
        fn try_start(&self) -> bool {
            self.0
                .compare_exchange(0, 1, Ordering::AcqRel, Ordering::Acquire)
                .is_ok()
        }

        fn cancel_if_queued(&self) -> bool {
            self.0
                .compare_exchange(0, 2, Ordering::AcqRel, Ordering::Acquire)
                .is_ok()
        }
    }

    fn on_window_thread<T: Send + 'static>(
        owner: &tauri::WebviewWindow,
        operation: impl FnOnce() -> CommandResult<T> + Send + 'static,
    ) -> CommandResult<T> {
        let parent = owner
            .hwnd()
            .map_err(|e| CommandError::new("FOCUS_ENTRY_RASTER_FAILED", e.to_string()))?
            .0;
        if unsafe { GetWindowThreadProcessId(parent, ptr::null_mut()) == GetCurrentThreadId() } {
            return operation();
        }
        let (send, receive) = mpsc::sync_channel(1);
        let permit = Arc::new(UiDispatchPermit::default());
        let on_gui_thread = Arc::clone(&permit);
        owner
            .run_on_main_thread(move || {
                if on_gui_thread.try_start() {
                    let _ = send.send(operation());
                }
            })
            .map_err(|e| CommandError::new("FOCUS_ENTRY_RASTER_FAILED", e.to_string()))?;
        match receive.recv_timeout(Duration::from_secs(2)) {
            Ok(result) => result,
            Err(error) => {
                let detail = if permit.cancel_if_queued() {
                    "queued native popup operation cancelled before execution"
                } else {
                    "native popup operation already started; completion uncertain"
                };
                Err(CommandError::new(
                    "FOCUS_ENTRY_RASTER_FAILED",
                    format!("window thread: {error}; {detail}"),
                ))
            }
        }
    }

    fn popup_is_topmost(popup: Handle) -> bool {
        unsafe { GetWindowLongPtrW(popup, GWL_EXSTYLE) & WS_EX_TOPMOST as isize != 0 }
    }

    fn show_stationary_popup(popup: Handle) -> CommandResult<()> {
        // The hidden raster was created in the topmost band. Showing it
        // must not depend on Windows granting a foreground z-order change.
        if unsafe {
            SetWindowPos(
                popup,
                ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOZORDER | SWP_SHOWWINDOW,
            )
        } == 0
        {
            return Err(failure("show stationary Board popup"));
        }
        if !popup_is_topmost(popup) {
            return Err(CommandError::new(
                "FOCUS_ENTRY_RASTER_FAILED",
                "stationary Board popup did not acquire topmost lease",
            ));
        }
        Ok(())
    }

    fn move_popup(popup: Handle, x: i32, y: i32, width: i32, height: i32) -> CommandResult<()> {
        // Motion changes geometry only. Do not recalculate z-order every tick.
        if unsafe {
            SetWindowPos(
                popup,
                ptr::null_mut(),
                x,
                y,
                width,
                height,
                SWP_NOACTIVATE | SWP_NOZORDER,
            )
        } == 0
        {
            return Err(failure("move pixel popup"));
        }
        if !popup_is_topmost(popup) {
            return Err(CommandError::new(
                "FOCUS_ENTRY_RASTER_FAILED",
                "moving Board popup lost topmost lease",
            ));
        }
        Ok(())
    }

    fn handoff_main_to_popup(
        owner: &tauri::WebviewWindow,
        main: Handle,
        popup: Handle,
    ) -> CommandResult<()> {
        const TRANSITIONS_FORCEDISABLED: u32 = 3;
        let disable_fade = |disabled: i32| {
            let result = unsafe {
                DwmSetWindowAttribute(
                    main,
                    TRANSITIONS_FORCEDISABLED,
                    (&disabled as *const i32).cast(),
                    4,
                )
            };
            if result < 0 {
                return Err(CommandError::new(
                    "FOCUS_ENTRY_RASTER_FAILED",
                    format!("set Main transitions disabled={disabled}: HRESULT {result:#x}"),
                ));
            }
            Ok(())
        };

        #[cfg(feature = "physical-observability")]
        crate::physical_trace::record(
            "main-focus-raster-handoff",
            serde_json::json!({"stage":"before-swap","mainHwnd":main as usize,"popupHwnd":popup as usize}),
        );
        disable_fade(1)?;
        let swapped = (|| {
            // The popup is still stationary over Main. Tauri processes hide
            // inline on this GUI thread and updates Tao's visibility flags.
            // Hiding Main directly with Win32 leaves Tao unable to show it.
            show_stationary_popup(popup)?;
            unsafe {
                InvalidateRect(popup, ptr::null(), 0);
                UpdateWindow(popup);
            }
            // Do not hide the outgoing real window when the replacement
            // has failed to paint. The direct Focus fallback still owns Main.
            let pixels = unsafe { GetWindowLongPtrW(popup, USER_DATA) as *const Pixels };
            if pixels.is_null() || !unsafe { (*pixels).painted } {
                return Err(CommandError::new(
                    "FOCUS_ENTRY_RASTER_FAILED",
                    "initial pixel popup frame did not paint",
                ));
            }
            // WM_PAINT success is not a compositor present. Submit the GDI
            // batch and wait for a DWM barrier while Main is still visible
            // and the popup remains stationary over its original rectangle.
            if unsafe { GdiFlush() } == 0 {
                return Err(failure("submit stationary Board popup GDI batch"));
            }
            let presented = unsafe { DwmFlush() };
            let popup_visible = unsafe { IsWindowVisible(popup) } != 0;
            let main_visible = unsafe { IsWindowVisible(main) } != 0;
            #[cfg(feature = "physical-observability")]
            crate::physical_trace::record(
                "main-focus-raster-handoff",
                serde_json::json!({
                    "stage":"popup-present-barrier","mainHwnd":main as usize,"popupHwnd":popup as usize,
                    "dwmHresult":presented,"mainVisible":main_visible,"popupVisible":popup_visible,
                    "stackBeforeHide":popup_stack_sample(popup)
                }),
            );
            if presented < 0 || !popup_visible || !main_visible || !popup_is_topmost(popup) {
                return Err(CommandError::new(
                    "FOCUS_ENTRY_RASTER_FAILED",
                    "stationary Board popup submission barrier failed",
                ));
            }
            owner.hide().map_err(|error| {
                CommandError::new("FOCUS_ENTRY_RASTER_FAILED", format!("hide Main: {error}"))
            })?;
            #[cfg(feature = "physical-observability")]
            let stack_after_hide = popup_stack_sample(popup);
            let painted = unsafe { DwmFlush() };
            #[cfg(feature = "physical-observability")]
            crate::physical_trace::record(
                "main-focus-popup-stack",
                serde_json::json!({
                    "mainHwnd":main as usize,"popupHwnd":popup as usize,
                    "afterHide":stack_after_hide,"afterBarrier":popup_stack_sample(popup),
                    "dwmHresult":painted
                }),
            );
            if painted < 0 || unsafe { IsWindowVisible(main) } != 0 || !popup_is_topmost(popup) {
                return Err(CommandError::new(
                    "FOCUS_ENTRY_RASTER_FAILED",
                    "Main hide did not reach the compositor before the Board morph",
                ));
            }
            Ok(())
        })();
        // Restore the ordinary Main window policy even when the swap fails.
        let restored = disable_fade(0);
        let result = swapped.and(restored);
        #[cfg(feature = "physical-observability")]
        crate::physical_trace::record(
            "main-focus-raster-handoff",
            serde_json::json!({
                "stage":"after-flush","ok":result.is_ok(),"mainHwnd":main as usize,"popupHwnd":popup as usize,
                "mainVisible":unsafe { IsWindowVisible(main) } != 0,
                "popupVisible":unsafe { IsWindowVisible(popup) } != 0
            }),
        );
        result
    }

    pub(crate) struct Raster {
        owner: tauri::WebviewWindow,
        hwnd: usize,
        armed: bool,
    }
    impl Raster {
        pub(crate) fn begin(
            owner: &tauri::WebviewWindow,
            rect: PhysicalRect,
            visible: tauri::PhysicalSize<u32>,
            png: &[u8],
        ) -> CommandResult<Self> {
            let (width, height) = dimensions(rect)?;
            let bgra =
                crate::focus_frame_capture::compact_bgra(png, visible.width, visible.height)?;
            let source_width = visible.width as i32;
            let source_height = visible.height as i32;
            let main = owner
                .hwnd()
                .map_err(|e| CommandError::new("FOCUS_ENTRY_RASTER_FAILED", e.to_string()))?
                .0 as usize;
            let main_window = owner.clone();
            let hwnd = on_window_thread(owner, move || {
                let class_name = wide(CLASS);
                let instance = unsafe { GetModuleHandleW(ptr::null()) };
                let class = WindowClass {
                    style: 0,
                    procedure,
                    class_extra: 0,
                    window_extra: 0,
                    instance,
                    icon: ptr::null_mut(),
                    cursor: ptr::null_mut(),
                    background: ptr::null_mut(),
                    menu: ptr::null(),
                    name: class_name.as_ptr(),
                };
                if unsafe { RegisterClassW(&class) } == 0 && unsafe { GetLastError() } != 1410 {
                    return Err(failure("register pixel popup"));
                }
                // Unowned WS_POPUP: hiding Main must not implicitly hide the
                // raster while it moves onto another display.
                let hwnd = unsafe {
                    CreateWindowExW(
                        BOARD_RASTER_EX_STYLE,
                        class_name.as_ptr(),
                        class_name.as_ptr(),
                        0x80000000,
                        rect.position.x,
                        rect.position.y,
                        width,
                        height,
                        ptr::null_mut(),
                        ptr::null_mut(),
                        instance,
                        ptr::null_mut(),
                    )
                };
                if hwnd.is_null() {
                    return Err(failure("create pixel popup"));
                }
                let pixels = Box::into_raw(Box::new(Pixels {
                    bgra,
                    width: source_width,
                    height: source_height,
                    painted: false,
                }));
                unsafe { SetWindowLongPtrW(hwnd, USER_DATA, pixels as isize) };
                if unsafe { GetWindowLongPtrW(hwnd, USER_DATA) } != pixels as isize {
                    unsafe {
                        DestroyWindow(hwnd);
                        drop(Box::from_raw(pixels));
                    }
                    return Err(failure("attach pixel popup frame"));
                }
                let prepared = (|| {
                    if unsafe { SetTimer(hwnd, 1, 8_000, ptr::null_mut()) } == 0 {
                        return Err(failure("arm raster watchdog"));
                    }
                    handoff_main_to_popup(&main_window, main as Handle, hwnd)?;
                    Ok(hwnd as usize)
                })();
                if let Err(mut error) = prepared {
                    // A submission or policy-restore error can occur after
                    // Main is already hidden. Repaint Main under the cover
                    // before removing it and letting the caller retry.
                    if unsafe { IsWindowVisible(main as Handle) } == 0 {
                        if let Err(recovery) = crate::main_focus_morph::reveal_opaque(&main_window)
                        {
                            error = CommandError::new(
                                "FOCUS_ENTRY_RASTER_FAILED",
                                format!("{error}; restore Main after failed handoff: {recovery}"),
                            );
                        }
                    }
                    unsafe {
                        DestroyWindow(hwnd);
                    }
                    return Err(error);
                }
                prepared
            })?;
            Ok(Self {
                owner: owner.clone(),
                hwnd,
                armed: true,
            })
        }
        pub(crate) fn set_rect(&self, rect: PhysicalRect) -> CommandResult<()> {
            let (width, height) = dimensions(rect)?;
            let id = self.hwnd;
            on_window_thread(&self.owner, move || {
                let hwnd = id as Handle;
                if unsafe { IsWindow(hwnd) } == 0 {
                    return Err(failure("raster expired"));
                }
                move_popup(hwnd, rect.position.x, rect.position.y, width, height)?;
                unsafe {
                    (*(GetWindowLongPtrW(hwnd, USER_DATA) as *mut Pixels)).painted = false;
                    InvalidateRect(hwnd, ptr::null(), 0);
                    UpdateWindow(hwnd);
                    DwmFlush();
                }
                if !unsafe { (&*(GetWindowLongPtrW(hwnd, USER_DATA) as *const Pixels)).painted } {
                    return Err(CommandError::new(
                        "FOCUS_ENTRY_RASTER_FAILED",
                        "moved pixel popup frame did not paint",
                    ));
                }
                Ok(())
            })
        }
        pub(crate) fn release(&mut self) -> CommandResult<()> {
            if !self.armed {
                return Ok(());
            }
            let id = self.hwnd;
            on_window_thread(&self.owner, move || {
                let hwnd = id as Handle;
                if unsafe { IsWindow(hwnd) } != 0 && unsafe { DestroyWindow(hwnd) } == 0 {
                    return Err(failure("release pixel popup"));
                }
                Ok(())
            })?;
            self.armed = false;
            Ok(())
        }
    }
    impl Drop for Raster {
        fn drop(&mut self) {
            if let Err(error) = self.release() {
                eprintln!("Could not release Board raster: {error}");
            }
        }
    }
    #[cfg(test)]
    mod dispatch_tests {
        use super::*;

        struct TestWindow(Handle);

        impl TestWindow {
            fn new(ex_style: u32) -> Self {
                let class = wide("STATIC");
                let title = wide("Narro raster stacking regression");
                let hwnd = unsafe {
                    CreateWindowExW(
                        ex_style,
                        class.as_ptr(),
                        title.as_ptr(),
                        0x80000000,
                        0,
                        0,
                        2,
                        2,
                        ptr::null_mut(),
                        ptr::null_mut(),
                        GetModuleHandleW(ptr::null()),
                        ptr::null_mut(),
                    )
                };
                assert!(!hwnd.is_null(), "create isolated test popup");
                Self(hwnd)
            }
        }

        impl Drop for TestWindow {
            fn drop(&mut self) {
                unsafe { DestroyWindow(self.0) };
            }
        }

        #[test]
        fn temporary_raster_remains_above_ordinary_window_when_it_is_raised() {
            const GW_HWNDNEXT: u32 = 2;
            let raster = TestWindow::new(BOARD_RASTER_EX_STYLE);
            let peer = TestWindow::new(BOARD_RASTER_EX_STYLE & !WS_EX_TOPMOST);
            assert!(popup_is_topmost(raster.0));
            assert_eq!(unsafe { IsWindowVisible(raster.0) }, 0);
            show_stationary_popup(raster.0).expect("acquire bounded topmost lease");
            assert!(popup_is_topmost(raster.0));
            // Raise an ordinary window as the OS can do on Main deactivation.
            // No foreground manipulation is needed for this z-order contract.
            assert_ne!(
                unsafe {
                    SetWindowPos(
                        peer.0,
                        ptr::null_mut(),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                    )
                },
                0
            );
            assert!(!popup_is_topmost(peer.0));
            move_popup(raster.0, 1, 1, 3, 3).expect("preserve lease during geometry step");
            assert!(popup_is_topmost(raster.0));
            assert_ne!(unsafe { GetForegroundWindow() }, raster.0);
            let mut below = raster.0;
            let mut found = false;
            for _ in 0..4096 {
                below = unsafe { GetWindow(below, GW_HWNDNEXT) };
                if below == peer.0 {
                    found = true;
                    break;
                }
                if below.is_null() {
                    break;
                }
            }
            assert!(found, "ordinary raised window must remain below raster");
        }

        #[test]
        fn timeout_prevents_a_late_queued_popup_operation() {
            let permit = UiDispatchPermit::default();
            assert!(permit.cancel_if_queued());
            assert!(
                !permit.try_start(),
                "late GUI callback must not create popup"
            );
            assert!(!permit.cancel_if_queued());
        }

        #[test]
        fn already_started_gui_operation_is_not_falsely_reported_cancelled() {
            let permit = UiDispatchPermit::default();
            assert!(permit.try_start());
            assert!(!permit.cancel_if_queued());
            assert!(!permit.try_start());
        }
    }
}

#[cfg(not(windows))]
mod native {
    use super::{CommandError, CommandResult, PhysicalRect};
    pub(crate) struct Raster;
    impl Raster {
        pub(crate) fn begin(
            _: &tauri::WebviewWindow,
            _: PhysicalRect,
            _: tauri::PhysicalSize<u32>,
            _: &[u8],
        ) -> CommandResult<Self> {
            Err(CommandError::new(
                "FOCUS_ENTRY_RASTER_FAILED",
                "Windows pixel popup required",
            ))
        }
        pub(crate) fn set_rect(&self, _: PhysicalRect) -> CommandResult<()> {
            Ok(())
        }
        pub(crate) fn release(&mut self) -> CommandResult<()> {
            Ok(())
        }
    }
}

pub(crate) use native::Raster;
