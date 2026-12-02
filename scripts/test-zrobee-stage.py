import importlib.util
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import duckdb

spec = importlib.util.spec_from_file_location('zrobee_loader', Path(__file__).with_name('export-zrobee-overture.py'))
loader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(loader)


class CatalogStage(unittest.TestCase):
    def test_completed_download_survives_failed_merge_and_reuses_only_current_input(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder, 'data.parquet')
            dest = Path(folder, 'catalog.sqlite')
            with duckdb.connect() as db:
                db.execute("""copy (select 'p1' id, {'primary':'Firma'} names,
                  {'primary':'plumbing','alternates':[]::varchar[]} taxonomy,
                  ['info@example.at'] emails, ['0123456'] phones, ['https://example.at'] websites,
                  [{'locality':'Wien','country':'AT','postcode':'1010','freeform':'Street'}] addresses,
                  {'xmin':16.37,'ymin':48.21} bbox, 0.99 confidence, 'open' operating_status,
                  [{'dataset':'fixture'}] sources) to ? (format parquet)""", [str(source)])
            args = ('2026-11-18.0', dest, ['AT'], {'plumbing':'plumber'}, 0.5, [str(source)])
            with patch.object(loader, 'merge', side_effect=RuntimeError('interrupted')):
                with self.assertRaises(RuntimeError):
                    loader.load(*args)
            stage = Path(str(dest) + '.load-AT.sqlite')
            with patch('time.sleep', side_effect=RuntimeError('interrupted after commit')):
                with self.assertRaisesRegex(RuntimeError, 'after commit'):
                    loader.merge(dest, stage, ['AT'], args[0], {'AT': 1}, 1, step=1)
            with closing(sqlite3.connect(dest)) as db:
                self.assertEqual(db.execute('select phase,after_row from catalog_merge_progress').fetchone(), ('merge', 1))
                db.execute("create trigger already_processed before insert on places begin select raise(abort,'repeated batch'); end")
            with patch.object(duckdb, 'connect', side_effect=AssertionError('repeated download')):
                loader.load(*args)
            with closing(sqlite3.connect(dest)) as db:
                self.assertEqual(db.execute('select count(*) from catalog_merge_progress').fetchone()[0], 0)
                db.execute('drop trigger already_processed')
                db.execute("update places set web_email='old@example.at',web_services='[1]',web_status='email',website='https://old.at'")
                db.commit()
            loader.load(*args)
            with closing(sqlite3.connect(dest)) as db:
                self.assertEqual(db.execute('select service,website,web_email,web_services,web_status from places').fetchone(),
                                 ('plumber', 'https://example.at', None, None, None))


if __name__ == '__main__':
    unittest.main()

