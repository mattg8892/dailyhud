// The map on the Go screen. Hold a finger on it to drop a pin. It only draws and reports the spot:
// everything else happens in GoActivity.
'use strict';
const app = window.DailyHUD || { pin() {}, ready() {}, trouble() {} };
const map = new maplibregl.Map({
  container: 'map', style: window.MAP_STYLE || 'https://tiles.openfreemap.org/styles/liberty',
  center: [-98, 39.5], zoom: 3, attributionControl: { compact: true }, pitchWithRotate: false, dragRotate: false,
});
map.touchZoomRotate.disableRotation();
let pin, me;

function drop(at, tell) {
  if (!pin) {
    pin = new maplibregl.Marker({ color: '#e5322d', draggable: true });
    pin.on('dragend', () => { const p = pin.getLngLat(); app.pin(p.lat, p.lng); });
  }
  pin.setLngLat(at).addTo(map);
  if (tell) app.pin(at.lat, at.lng);
}

// Press and hold: one finger, in one place, for half a second.
let hold, from, heldAt = 0;
const stop = () => { clearTimeout(hold); hold = undefined; };
map.on('touchstart', e => {
  stop();
  if (e.points.length !== 1) return;
  from = e.point;
  const at = e.lngLat;
  hold = setTimeout(() => { hold = undefined; heldAt = Date.now(); drop(at, true); }, 500);
});
map.on('touchmove', e => { if (hold && (e.points.length !== 1 || e.point.dist(from) > 10)) stop(); });
for (const end of ['touchend', 'touchcancel', 'movestart']) map.on(end, stop);
map.on('contextmenu', e => { if (Date.now() - heldAt > 1500) { stop(); heldAt = Date.now(); drop(e.lngLat, true); } });

// Called from the app.
window.show = (lat, lon) => { drop(new maplibregl.LngLat(lon, lat), false); map.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 14), duration: 900 }); };
window.clearPin = () => { if (pin) pin.remove(); };
window.here = (lat, lon, go) => {
  if (!me) { const dot = document.createElement('div'); dot.className = 'me'; me = new maplibregl.Marker({ element: dot }); }
  me.setLngLat([lon, lat]).addTo(map);
  if (go) map.jumpTo({ center: [lon, lat], zoom: 13 });
};
let told = false;
map.on('error', () => { if (!told && !map.isStyleLoaded()) { told = true; app.trouble(); } });
app.ready();
