import importlib.util,pathlib,tempfile,json,unittest,hashlib,time,os,zipfile,io,subprocess
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('uploader',pathlib.Path(__file__).with_name('upload-physical-evidence.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
launcher_spec=importlib.util.spec_from_file_location('launcher',pathlib.Path(__file__).with_name('run-capture-and-upload.py')) if pathlib.Path(__file__).with_name('run-capture-and-upload.py').is_file() else None
class TransferTests(unittest.TestCase):
 def test_review_packet_refuses_automatic_or_unconfirmed_upload(self):
  with tempfile.TemporaryDirectory() as t:
   root=pathlib.Path(t)
   (root/'session.json').write_text(json.dumps({'state':'FROZEN','recording':{'closed':True},'deliveryMode':'review'}))
   (root/'desktop.mkv').write_bytes(b'local-private-fixture')
   with patch.object(m,'gh') as remote,patch.object(m.tempfile,'TemporaryDirectory') as staging:
    with self.assertRaisesRegex(RuntimeError,'PRIVACY_REVIEW_REQUIRED'):m.upload(root,'owner/repo','test')
    remote.assert_not_called();staging.assert_not_called()
   self.assertFalse((root/'UPLOAD_RECEIPT.json').exists())
   self.assertEqual((root/'desktop.mkv').read_bytes(),b'local-private-fixture')
   assets=[]
   def fake(*a,binary=False):
    if a[:2]==('release','view'):return json.dumps({'id':'graphql-id','isDraft':True,'url':'https://example.invalid/draft'})
    if a[:2]==('release','upload'):
     p=pathlib.Path(a[3]);assets.append({'id':7,'name':p.name,'size':p.stat().st_size,'digest':'sha256:'+m.digest(p)});return ''
    if a[0]=='api' and '/assets?' in a[1]:return json.dumps(assets)
    if a[0]=='api':return json.dumps([{'id':1,'tag_name':'test'}])
    raise AssertionError(a)
   with patch.object(m,'gh',side_effect=fake):
    receipt=m.upload(root,'owner/repo','test',confirm_clean=True)
   self.assertEqual(receipt['status'],'UPLOADED_VERIFIED')
   self.assertTrue(receipt['privacyReviewConfirmed'])
   self.assertEqual(json.loads((root/'UPLOAD_STATUS.json').read_text())['confirmedClean'],True)
 def test_campaign_archive_cannot_bypass_nested_privacy_hold(self):
  with tempfile.TemporaryDirectory() as t:
   root=pathlib.Path(t)
   (root/'complete-analysis').mkdir();(root/'complete-analysis/FINAL_ANALYSIS.md').write_text('fixture')
   nested=root/'held';nested.mkdir()
   (nested/'session.json').write_text(json.dumps({'schema':'narro-physical-session/v1','state':'FROZEN','recording':{'closed':True},'deliveryMode':'review'}))
   (nested/'desktop.mkv').write_bytes(b'local-only')
   with patch.object(m,'gh') as remote,patch.object(m.tempfile,'TemporaryDirectory') as staging:
    for confirmed in (False,True):
     with self.assertRaisesRegex(RuntimeError,'nested held session'):m.upload(root,'owner/repo','test',confirm_clean=confirmed)
    remote.assert_not_called();staging.assert_not_called()
   self.assertEqual((nested/'desktop.mkv').read_bytes(),b'local-only')
 def test_review_capability_requires_admitted_bytes_and_explicit_support(self):
  self.assertIsNotNone(launcher_spec,'review launcher must be present in this source')
  launcher=importlib.util.module_from_spec(launcher_spec);launcher_spec.loader.exec_module(launcher)
  with tempfile.TemporaryDirectory() as t:
   root=pathlib.Path(t);controller=root/'physical-session.mjs';uploader=root/'upload-physical-evidence.py'
   controller.write_bytes(b'controller fixture');uploader.write_bytes(b'uploader fixture')
   source='a'*40
   manifest=root/'manifest.json'
   manifest.write_text(json.dumps({'schema':'narro-ci-artifact-provenance/v1','kind':'physical','sourceSha':source,'files':[{'path':'scripts/'+p.name,'bytes':p.stat().st_size,'sha256':m.digest(p)} for p in (controller,uploader)]}))
   candidate={'controllerPath':str(controller),'manifestPath':str(manifest),'sourceSha':source}
   with patch.object(launcher.subprocess,'run',return_value=subprocess.CompletedProcess([],0,'{"schema":"narro-physical-controller-capabilities/v1","deliveryModes":["immediate","review"]}','')) as probe:
    self.assertEqual(launcher.review_options(candidate),['--delivery-mode','review'])
    probe.assert_called_once()
   with patch.object(launcher.subprocess,'run',return_value=subprocess.CompletedProcess([],0,'{"schema":"narro-physical-controller-capabilities/v1","deliveryModes":["immediate"]}','')):
    with self.assertRaisesRegex(ValueError,'does not support'):launcher.review_options(candidate)
   uploader.write_bytes(b'changed')
   with patch.object(launcher.subprocess,'run') as probe:
    with self.assertRaisesRegex(ValueError,'exact admitted'):launcher.review_options(candidate)
    probe.assert_not_called()

 def test_frozen_transfer_and_retry(self):
  with tempfile.TemporaryDirectory() as t:
   root=pathlib.Path(t)/'session';root.mkdir();(root/'session.json').write_text(json.dumps({'state':'FROZEN','recording':{'closed':True}}));(root/'desktop.mkv').write_bytes(b'original-video');assets=[];payloads=[]
   (root/'nested').mkdir();(root/'nested/UPLOAD_STATUS.json').write_bytes(b'evidence, not root delivery state')
   fail_after_upload=[False]
   def fake(*a,binary=False):
    if a[:2]==('release','view'):return json.dumps({'id':'graphql-id','isDraft':True,'url':'https://example.invalid/draft'})
    if a[:2]==('release','upload'):
     p=pathlib.Path(a[3]);payloads.append(p.read_bytes());assets.append({'id':7+len(assets),'name':p.name,'size':p.stat().st_size,'digest':'sha256:'+m.digest(p)})
     if fail_after_upload[0]:raise RuntimeError('connection lost after remote upload')
     return ''
    if a[0]=='api' and '/assets?' in a[1]:return json.dumps(assets)
    if a[0]=='api':return json.dumps([{'id':1,'tag_name':'test'}])
    raise AssertionError(a)
   m.gh=fake
   (root/'UPLOAD_STATUS.json').write_text('{"status":"UPLOAD_PENDING","utc":"first"}')
   a=m.upload(root,'owner/repo','test');time.sleep(2.1)
   (root/'UPLOAD_STATUS.json').write_text('{"status":"UPLOADED_VERIFIED","utc":"second"}')
   for p in root.rglob('*'):
    if p.is_file():os.utime(p,(1700000000,1700000000))
   b=m.upload(root,'owner/repo','test')
   self.assertEqual(a['status'],'UPLOADED_VERIFIED');self.assertEqual(a['sha256'],b['sha256']);self.assertEqual(len(assets),1)
   self.assertEqual((root/'desktop.mkv').read_bytes(),b'original-video')
   with zipfile.ZipFile(io.BytesIO(payloads[0])) as z:
    self.assertEqual(z.read('session/desktop.mkv'),b'original-video')
    self.assertIn('session/nested/UPLOAD_STATUS.json',z.namelist())
    self.assertNotIn('session/UPLOAD_STATUS.json',z.namelist())
    extracted=pathlib.Path(t)/'extracted';z.extractall(extracted)
   c=m.upload(extracted/'session','owner/repo','test')
   self.assertEqual(a['sha256'],c['sha256']);self.assertEqual(len(assets),1)
   (root/'desktop.mkv').write_bytes(b'changed-video')
   fail_after_upload[0]=True
   with self.assertRaisesRegex(RuntimeError,'connection lost'):m.upload(root,'owner/repo','test')
   fail_after_upload[0]=False
   d=m.upload(root,'owner/repo','test')
   self.assertNotEqual(a['sha256'],d['sha256']);self.assertEqual(len(assets),2)
 def test_upload_failure_cleans_private_staging_and_retains_original(self):
  with tempfile.TemporaryDirectory() as t:
   root=pathlib.Path(t)/'session';root.mkdir()
   (root/'session.json').write_text(json.dumps({'state':'FROZEN','recording':{'closed':True}}))
   (root/'desktop.mkv').write_bytes(b'original-private-video')
   staged=[]
   original_temp=m.tempfile.TemporaryDirectory
   def capture_temp(*args,**kwargs):
    candidate=original_temp(*args,**kwargs);staged.append(pathlib.Path(candidate.name));return candidate
   def failing_gh(*args,binary=False):
    if args[:2]==('release','view'):return json.dumps({'id':1,'isDraft':True,'url':'https://example.invalid/draft'})
    if args[:2]==('release','upload'):raise RuntimeError('simulated remote upload failure')
    if args[0]=='api' and '/assets?' in args[1]:return '[]'
    if args[0]=='api':return json.dumps([{'id':1,'tag_name':'test'}])
    raise AssertionError(args)
   m.gh=failing_gh
   with patch.object(m.tempfile,'TemporaryDirectory',side_effect=capture_temp):
    with self.assertRaisesRegex(RuntimeError,'simulated remote upload failure'):
     m.upload(root,'owner/repo','test')
   self.assertTrue(staged,'the test must exercise actual ZIP staging')
   self.assertTrue(all(not directory.exists() for directory in staged),
                   'staged private ZIP and temporary directory must be erased on error')
   self.assertEqual((root/'desktop.mkv').read_bytes(),b'original-private-video')
   self.assertFalse((root/'UPLOAD_RECEIPT.json').exists())
 def test_live_packet_refused(self):
  with tempfile.TemporaryDirectory() as t:
   p=pathlib.Path(t);(p/'session.json').write_text(json.dumps({'state':'CAPTURING'}))
   with self.assertRaisesRegex(RuntimeError,'unfrozen/live'):m.upload(p,'owner/repo','test')
 def test_published_release_refused(self):
  with tempfile.TemporaryDirectory() as t:
   p=pathlib.Path(t);(p/'session.json').write_text(json.dumps({'state':'FROZEN','recording':{'closed':True}}))
   (p/'desktop.mkv').write_bytes(b'private-evidence')
   m.gh=lambda *a,**k:json.dumps({'id':1,'isDraft':False})
   staged=[]
   original_temp=m.tempfile.TemporaryDirectory
   def capture_temp(*args,**kwargs):
    candidate=original_temp(*args,**kwargs);staged.append(pathlib.Path(candidate.name));return candidate
   with patch.object(m.tempfile,'TemporaryDirectory',side_effect=capture_temp):
    with self.assertRaisesRegex(RuntimeError,'published'):m.upload(p,'owner/repo','test')
   self.assertTrue(staged)
   self.assertTrue(all(not directory.exists() for directory in staged))
   self.assertEqual((p/'desktop.mkv').read_bytes(),b'private-evidence')
if __name__=='__main__':unittest.main()
