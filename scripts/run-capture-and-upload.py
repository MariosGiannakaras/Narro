"""Run an immutable admitted supervisor; upload immediately after all its writers exit."""
import pathlib,subprocess,json,sys,hashlib,shutil,os,re
from datetime import date
import argparse

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("pr", type=int)
parser.add_argument("--real-cycle", action="store_true")
parser.add_argument("--reduced", action="store_true")
args = parser.parse_args()
pr = args.pr
helpers = pathlib.Path(__file__).resolve().parent
base = pathlib.Path(os.environ["NARRO_CAPTURE_WORKSPACE"]).resolve(strict=True)
register_path = pathlib.Path(os.environ["NARRO_CAPTURE_REGISTER"]).resolve(strict=True)
register=json.loads(register_path.read_text())
c=next(c for c in register['candidates'] if c['pr']==pr)
head=json.loads(subprocess.check_output(['gh','pr','view',str(pr),'--repo','MariosGiannakaras/Narro','--json','headRefOid']))['headRefOid']
if head != c['sourceSha']:
 raise ValueError('Candidate head changed; refresh admission')
if hashlib.sha256(pathlib.Path(c['exePath']).read_bytes()).hexdigest() != c['exeSha256']:
 raise ValueError('Executable hash differs from the admitted register')
campaign=os.environ.get('NARRO_CAPTURE_CAMPAIGN', 'campaign-'+date.today().strftime('%Y%m%d'))
if not re.fullmatch(r'campaign-\d{8}',campaign):
 raise ValueError('Expected a campaign-YYYYMMDD directory name')
parent=base/'PhysicalEvidence'/campaign
parent.mkdir(parents=True, exist_ok=True)
real_cycle = args.real_cycle
max_seconds = int(os.environ.get('NARRO_CAPTURE_MAX_SECONDS', '2400' if real_cycle else '1200'))
if not 30 <= max_seconds <= 3600:
 raise ValueError('Capture deadline must be 30–3600 seconds')
if real_cycle and max_seconds <= 1800:
 raise ValueError('Allow more than 30 minutes for the full Work/Break cycle and normal Quit')
ffmpeg = shutil.which("ffmpeg")
if not ffmpeg or not pathlib.Path(ffmpeg).with_name("ffprobe.exe").is_file():
 raise ValueError("Put the matched ffmpeg.exe and ffprobe.exe directory on PATH")
command=['node',c['controllerPath'],'start','--exe',c['exePath'],'--manifest',c['manifestPath'],'--ffmpeg',ffmpeg,'--root',str(parent)]
child_env=os.environ.copy();reduced=args.reduced
if reduced:
 child_env['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS']=(child_env.get('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS','')+' --force-prefers-reduced-motion').strip()
child=subprocess.Popen(command,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding='utf8',errors='replace',env=child_env)
root=None
for line in child.stdout:
 print(line,end='',flush=True)
 if line.startswith('SESSION_ROOT='):
  root=pathlib.Path(line.strip().split('=',1)[1])
  (root/'MOTION_TEST_ENVIRONMENT.json').write_text(json.dumps({'requestedMode':'reduced' if reduced else 'system-preference','processOnlyBrowserFlag':'--force-prefers-reduced-motion' if reduced else None,'windowsSettingsChanged':False,'acceptanceLimit':'Verify actual renderer transition requests; process-only media preference override is not Windows Settings UI acceptance','documentation':'https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/webview-features-flags'},indent=2))
  watchdog_dir=parent/'watchdogs'
  watchdog_dir.mkdir(exist_ok=True)
  with (watchdog_dir/(root.name+'.log')).open('ab') as guard_log:
   guard=subprocess.Popen(['powershell.exe','-NoProfile','-File',str(helpers/'capture-batch-deadline.ps1'),'-SessionRoot',str(root),'-ControllerPath',c['controllerPath'],'-MaxSeconds',str(max_seconds)],stdout=guard_log,stderr=subprocess.STDOUT,creationflags=subprocess.CREATE_NO_WINDOW)
  (root/'BATCH_DEADLINE_CONFIG.json').write_text(json.dumps({'maxSeconds':max_seconds,'guardPid':guard.pid,'statusPath':str(watchdog_dir/(root.name+'.json')),'scope':'Exact admitted process only; controlled stop is not normal Quit; mutable watchdog status is outside the frozen packet'},indent=2))
  compatibility=parent/'PREFERENCE_COMPATIBILITY_PREPARATION.json'
  if pr in (389,419) and compatibility.exists() and json.loads(compatibility.read_text()).get('active'):
   shutil.copyfile(compatibility,root/compatibility.name)
code=child.wait()
if root and (root/'EVIDENCE_INDEX.json').exists() and (root/'ANALYSIS_BRIEF.md').exists():
 if (root/'UPLOAD_RECEIPT.json').exists():
  receipt=json.loads((root/'UPLOAD_RECEIPT.json').read_text())
  if receipt.get('status')=='UPLOADED_VERIFIED':
   print('Bundled uploader already verified packet: '+receipt['sha256'],flush=True);sys.exit(code)
 # All collection writers have exited before this independent upload begins.
 uploaded=subprocess.run(['python',str(helpers/'upload-physical-evidence.py'),'--root',str(root),'--tag',parent.name.replace('campaign-', 'physical-evidence-')])
 if uploaded.returncode:print('UPLOAD_PENDING: preserve packet and retry uploader',flush=True)
 sys.exit(uploaded.returncode or code)
sys.exit(code or 1)
