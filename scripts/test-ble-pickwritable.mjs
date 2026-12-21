/* Node unit/mock test for the Web Bluetooth writable-characteristic discovery in
   client/src/ble.js. Proves pickWritable matches the expanded thermal/OEM service
   UUIDs directly, falls back to scanning getPrimaryServices() for unusual vendor
   services (e.g. the YCP-801), skips GAP/GATT/Device-Info services, and returns
   null when nothing is writable. No browser required — ble.js has no import-time
   side effects (api.js is import-safe).

   Usage:
     node scripts/test-ble-pickwritable.mjs
*/
import { pickWritable } from '../client/src/ble.js';

const UUID = {
  thermal: '000018f0-0000-1000-8000-00805f9b34fb',
  mobile: 'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  issc: '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  gap: '00001800-0000-1000-8000-00805f9b34fb',
  gatt: '00001801-0000-1000-8000-00805f9b34fb',
  devInfo: '0000180a-0000-1000-8000-00805f9b34fb',
  oem: '00001234-0000-1000-8000-00805f9b34fb', // not in SERVICES — must be found via fallback
};

let pass = 0;
let fail = 0;
const check = (label, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`PASS ${label}`); }
  else { fail += 1; console.log(`FAIL ${label}${detail ? ' :: ' + detail : ''}`); }
};

const makeChar = ({ wr = false, w = false, id }) => {
  const c = { id, properties: { writeWithoutResponse: wr, write: w, read: true } };
  if (wr) c.writeValueWithoutResponse = async () => {};
  if (w) c.writeValue = async () => {};
  return c;
};
const makeSvc = (uuid, chars) => ({ uuid, getCharacteristics: async () => chars });
const makeServer = ({ byUuid = {}, primary = [] }) => ({
  getPrimaryService: async (uuid) => {
    if (byUuid[uuid]) return byUuid[uuid];
    throw new Error(`GATT: no such service ${uuid}`);
  },
  getPrimaryServices: async () => primary,
});
const readableChar = makeChar({ id: 'r-only' }); // read-only, must be ignored

/* 1) known thermal service 18f0 matched directly */
{
  const target = makeChar({ wr: true, id: 'wr' });
  const server = makeServer({ byUuid: { [UUID.thermal]: makeSvc(UUID.thermal, [readableChar, target]) } });
  const got = await pickWritable(server);
  check('18f0 matched directly (writeWithoutResponse)', got === target, got?.id);
}

/* 2) e7810a71-... matched directly */
{
  const target = makeChar({ w: true, id: 'w' });
  const server = makeServer({ byUuid: { [UUID.mobile]: makeSvc(UUID.mobile, [target]) } });
  const got = await pickWritable(server);
  check('e7810a71 matched directly (write)', got === target, got?.id);
}

/* 3) ISSC 49535343-... matched directly */
{
  const target = makeChar({ wr: true, id: 'issc-wr' });
  const server = makeServer({ byUuid: { [UUID.issc]: makeSvc(UUID.issc, [target]) } });
  const got = await pickWritable(server);
  check('49535343 matched directly', got === target, got?.id);
}

/* 4) unknown writable service found via getPrimaryServices fallback (YCP-801 case) */
{
  const target = makeChar({ wr: true, id: 'oem-wr' });
  const server = makeServer({
    byUuid: {}, // none of the known SERVICES offered
    primary: [makeSvc(UUID.gap, [readableChar]), makeSvc(UUID.oem, [readableChar, target])],
  });
  const got = await pickWritable(server);
  check('unknown writable service found via fallback scan', got === target, got?.id);
}

/* 5) GAP / GATT / Device-Info services are skipped even when they expose a write char */
{
  const server = makeServer({
    byUuid: {},
    primary: [
      makeSvc(UUID.gap, [makeChar({ wr: true, id: 'gap-wr' })]),
      makeSvc(UUID.gatt, [makeChar({ wr: true, id: 'gatt-wr' })]),
      makeSvc(UUID.devInfo, [makeChar({ w: true, id: 'devinfo-w' })]),
    ],
  });
  const got = await pickWritable(server);
  check('standard 1800/1801/180a skipped (no false positive)', got === null, got?.id);
}

/* 6) returns null when nothing is writable anywhere */
{
  const server = makeServer({
    byUuid: {},
    primary: [makeSvc(UUID.oem, [readableChar]), makeSvc(UUID.gap, [readableChar])],
  });
  const got = await pickWritable(server);
  check('null when no writable characteristic exists', got === null, got?.id);
}

/* 7) read-only characteristic on a known service does not short-circuit to it */
{
  const target = makeChar({ wr: true, id: 'second-wr' });
  const server = makeServer({
    byUuid: {
      [UUID.thermal]: makeSvc(UUID.thermal, [readableChar]), // known service but read-only → keep looking
      [UUID.mobile]: makeSvc(UUID.mobile, [target]),
    },
  });
  const got = await pickWritable(server);
  check('read-only known service is passed over for next writable service', got === target, got?.id);
}

/* 8) getPrimaryServices unavailable + no known service → null (no throw) */
{
  const server = makeServer({ byUuid: {}, primary: [] });
  server.getPrimaryServices = async () => { throw new Error('not permitted'); };
  let got = 'unset';
  try { got = await pickWritable(server); } catch (e) { got = `threw:${e.message}`; }
  check('handles getPrimaryServices rejection without throwing', got === null, String(got));
}

console.log(`\n=== BLE pickWritable: ${fail}/${pass + fail} failing ===`);
process.exit(fail ? 1 : 0);
