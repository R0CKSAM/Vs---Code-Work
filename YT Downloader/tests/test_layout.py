import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from PIL import Image
from core import Job,atomic_json
from layout import finalize,safe_name,stored_video,target_folder
from organize_sheet import parse_rows
from worker import receipt_files

class LayoutChecks(unittest.TestCase):
    def fixture(self,root):
        stage=root/'metadata';stage.mkdir();dest=root/'media'/'Hindi'
        job=Job.new('jNQXAC9IVRw',stage,'mp4');job.dest_dir=str(dest);job.organization_root=str(dest.parent);job.file_name='A name'
        video=stage/'original.mp4';video.write_bytes(b'unchanged-video-bytes')
        thumb=stage/'original.webp';Image.new('RGB',(320,180),'orange').save(thumb,'WEBP')
        return job,stage,{'mode':'mp4','title':'Title','video':str(video),'thumbnail':str(thumb)}

    def test_named_media_jpeg_pixels_and_resumable_receipt(self):
        with tempfile.TemporaryDirectory() as directory:
            job,stage,result=self.fixture(Path(directory));result=finalize(job,stage,result)
            video=Path(result['video']);image=Path(result['thumbnail'])
            self.assertEqual(video.name,'A name.mp4');self.assertEqual(video.read_bytes(),b'unchanged-video-bytes')
            self.assertEqual(image.name,'A name.jpg')
            with Image.open(image) as decoded:self.assertEqual((decoded.format,decoded.size),('JPEG',(320,180)))
            self.assertTrue((stage/'original.webp').is_file())
            self.assertEqual({p.suffix for p in video.parent.iterdir()},{'.mp4','.jpg'})
            atomic_json(stage/'completed.json',result)
            self.assertIsNotNone(receipt_files(stage,'mp4',target_folder(job)))
            self.assertEqual(finalize(job,stage,result),result)
            image.unlink();self.assertIsNone(receipt_files(stage,'mp4',target_folder(job)))
            self.assertEqual(stored_video(stage,job),video.resolve())

    def test_unrelated_thumbnail_and_video_are_never_overwritten(self):
        with tempfile.TemporaryDirectory() as directory:
            job,stage,result=self.fixture(Path(directory));dest=target_folder(job);dest.mkdir(parents=True)
            (dest/'A name.jpg').write_bytes(b'other image')
            result=finalize(job,stage,result)
            self.assertIn('[jNQXAC9IVRw]',Path(result['video']).stem)
            self.assertEqual((dest/'A name.jpg').read_bytes(),b'other image')

    def test_names_and_output_paths_are_bounded(self):
        self.assertEqual(safe_name('../A:B?'),'A B');self.assertEqual(safe_name('CON'),'_CON')
        job=Job.new('jNQXAC9IVRw','D:/metadata','mp4');job.dest_dir='D:/outside';job.organization_root='D:/allowed'
        with self.assertRaises(ValueError):target_folder(job)

    def test_sheet_duplicate_uses_filled_name_and_keeps_tabs_separate(self):
        rows,duplicates,errors=parse_rows({'tabs':[
            {'name':'Hindi','values':[[1,'https://youtu.be/jNQXAC9IVRw',''],[2,'https://youtu.be/jNQXAC9IVRw','Actual Name']]},
            {'name':'tamil','values':[[1,'https://youtu.be/jNQXAC9IVRw','Other name']]}]})
        self.assertFalse(errors);self.assertEqual(len(rows),2);self.assertEqual(len(duplicates),1)
        self.assertEqual(rows[0]['stem'],'Actual Name');self.assertEqual(rows[0]['rows'],[1,2])

if __name__=='__main__':unittest.main(verbosity=2)
