import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

// Cache parsed public pages, never a city's verdict. Bump the table version
// when extraction changes so new rules can recover previously missed contacts.
export function openContactCache(file) {
  const db=new DatabaseSync(file);
  // v2: Cloudflare/Joomla/script e-mail decoding and more phone labels.
  db.exec('pragma busy_timeout=150; pragma journal_mode=WAL; create table if not exists pages_v2(url text primary key, expires integer, data blob); create index if not exists pages_v2_expiry on pages_v2(expires)');
  try { db.exec('drop table if exists pages_v1'); } catch { /* Another collector still reads it; drop next time. */ }
  const get=db.prepare('select data from pages_v2 where url=? and expires>?');
  const put=db.prepare('insert or replace into pages_v2 values(?,?,?)');
  let writes=0;
  return {
    get(url) {
      if(url.search) return;
      const row=get.get(url.href,Date.now());
      if(!row) return;
      const data=JSON.parse(inflateRawSync(row.data,{maxOutputLength:131072}).toString());
      data.contactLinks=data.contactLinks.map(href=>new URL(href));
      return data;
    },
    put(url,details,ttl) {
      if(url.search || !ttl) return;
      const data=Buffer.from(JSON.stringify(details));
      if(data.length>131072) return;
      const bytes=deflateRawSync(data,{level:1});
      if(bytes.length>16384) return;
      put.run(url.href,Date.now()+Math.min(ttl,12*3600000),bytes);
      if(++writes%64===1) {
        db.prepare('delete from pages_v2 where expires<=?').run(Date.now());
        db.exec('delete from pages_v2 where rowid in (select rowid from pages_v2 order by expires desc limit -1 offset 4096)');
      }
    },
    close:()=>db.close(),
  };
}
