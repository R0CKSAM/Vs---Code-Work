import sys
import tempfile
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import duckdb
import pyarrow as pa
import pyarrow.parquet as pq
from parquet_reader_sources import parse_paths,source_sql,file_format

class Sources(unittest.TestCase):
    def test_windows_quoted_paths(self):
        values=parse_paths('"C:\\a folder\\file" "Y:\\other folder\\file.parquet"')
        self.assertEqual([str(p) for p in values],[r'C:\a folder\file',r'Y:\other folder\file.parquet'])
    def test_unquoted_spaces_and_newlines(self):
        self.assertEqual(len(parse_paths('D:\\a folder\n"D:\\b folder"')),2)
        self.assertEqual(str(parse_paths('D:\\a folder')[0]),r'D:\a folder')
    def test_bad_quotes(self):
        with self.assertRaises(ValueError):parse_paths('"D:\\not closed')
    def test_actual_formats_and_mixed_schema(self):
        with tempfile.TemporaryDirectory() as tmp:
            raw=Path(tmp)/'extensionless';raw.write_text('{"reqTimeSec":"1","raw_only":"yes"}\n')
            parquet=Path(tmp)/"it's a file.parquet";pq.write_table(pa.table({'reqTimeSec':['2'],'parquet_only':['yes']}),parquet)
            self.assertEqual(file_format(raw),'json')
            con=duckdb.connect();rows=con.execute(source_sql([raw,parquet])).fetchall()
            self.assertEqual(len(rows),2)
            self.assertEqual(len(con.description),3)
    def test_invalid_format_and_missing_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'wrong.parquet';p.write_text('Not Parquet or JSON')
            with self.assertRaises(ValueError):file_format(p)
            with self.assertRaises(ValueError):source_sql([Path(tmp)/'missing'])
    def test_gzip_without_extension(self):
        import gzip
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'gzip_file'
            with gzip.open(p,'wt') as f:f.write('{"reqTimeSec":"1"}\n')
            self.assertEqual(file_format(p),'json_gzip')
            self.assertEqual(duckdb.connect().execute('SELECT count(*) FROM ('+source_sql([p])+')').fetchone()[0],1)

if __name__=='__main__':unittest.main()
