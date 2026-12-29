import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { TaskAlertInbox } from "./TaskAlerts";
import { PomodoroResumePrompt } from "./PomodoroResumePrompt";
import { MainShortSessionNotice } from "./ShortSessionNotice";
import { ThemeRuntimeProvider } from "./ThemeRuntime";
import "./taskScheduleDialog.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ThemeRuntimeProvider>
      <App />
      <PomodoroResumePrompt />
      <MainShortSessionNotice />
      <TaskAlertInbox />
    </ThemeRuntimeProvider>
  </React.StrictMode>,
);
