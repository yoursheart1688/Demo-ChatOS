// Panel phải "Tích Hợp ChatOS" — Tab Giao hàng: tìm địa chỉ trên bản đồ → bảng địa chỉ · quãng đường · phí ship (riêng, không cần đơn).
// File này là một phần của chatos.js: server ghép các file trong frontend/chatos/js/14-panel (bên trong hàm buildInfoPanel) theo thứ tự tên.
// Khung "Đặt shipper giao hàng": tìm địa chỉ → bảng địa chỉ · km · phí ship. Chạy riêng, không cần đơn và không sửa đơn.
let shipMapFrame = null,
  shipMap = null,
  shipMapPins = null,
  shipMapPromise = null,
  shipMapView = ''; // địa chỉ đang căn khung: panel vẽ lại mà không đổi địa chỉ thì giữ nguyên chỗ nhân viên đang kéo / phóng to
const shipShopLocation = { lat: 10.7651858, lon: 106.6871501 };
function loadShipMap() {
  if (window.L) return Promise.resolve(window.L);
  if (shipMapPromise) return shipMapPromise;
  shipMapPromise = new Promise((resolve, reject) => {
    if (!document.querySelector('link[href="/public/vendor/leaflet/leaflet.css"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/public/vendor/leaflet/leaflet.css';
      document.head.append(link);
    }
    const script = document.createElement('script');
    script.src = '/public/vendor/leaflet/leaflet.js';
    script.onload = () => (window.L ? resolve(window.L) : reject(new Error('Leaflet unavailable')));
    script.onerror = reject;
    document.head.append(script);
  });
  return shipMapPromise;
}
function updateShipMap(dShip) {
  shipMapFrame.hidden = true;
  loadShipMap()
    .then((L) => {
      shipMapFrame.hidden = false;
      if (!shipMap) {
        shipMap = L.map(shipMapFrame, { worldCopyJump: true, minZoom: 1 }).setView([15, 0], 2);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '© OpenStreetMap',
        }).addTo(shipMap);
        shipMapPins = L.layerGroup().addTo(shipMap);
        new ResizeObserver(() => shipMap.invalidateSize()).observe(shipMapFrame);
      }
      shipMapPins.clearLayers();
      const view = JSON.stringify(dShip?.to || null),
        refit = view !== shipMapView;
      shipMapView = view;
      const shop = dShip?.shop || shipShopLocation;
      if (shop && Number.isFinite(shop.lat) && Number.isFinite(shop.lon)) {
        L.circleMarker([shop.lat, shop.lon], {
          radius: 7,
          color: '#0f766e',
          fillColor: '#14b8a6',
          fillOpacity: 1,
        })
          .bindTooltip('Quán')
          .addTo(shipMapPins);
      }
      const to = dShip?.to;
      if (to && Number.isFinite(to.lat) && Number.isFinite(to.lon)) {
        L.circleMarker([to.lat, to.lon], {
          radius: 7,
          color: '#b45309',
          fillColor: '#f59e0b',
          fillOpacity: 1,
        })
          .bindTooltip('Khách')
          .addTo(shipMapPins);
        if (shop && Number.isFinite(shop.lat) && Number.isFinite(shop.lon)) {
          L.polyline(
            [
              [shop.lat, shop.lon],
              [to.lat, to.lon],
            ],
            { color: '#0f766e', dashArray: '6 6' },
          ).addTo(shipMapPins);
          if (refit)
            shipMap.fitBounds(
              [
                [shop.lat, shop.lon],
                [to.lat, to.lon],
              ],
              { padding: [24, 24] },
            );
        } else if (refit) shipMap.setView([to.lat, to.lon], 10);
      } else if (refit) shipMap.setView([shop.lat, shop.lon], 2);
      requestAnimationFrame(() => shipMap.invalidateSize());
    })
    .catch(() => {
      shipMapFrame.hidden = true;
    });
}
function drawShip(d) {
  shipBox.replaceChildren();
  shipChip.textContent = d.dShip ? 'Đã chọn địa chỉ' : 'Chưa chọn địa chỉ';
  shipChip.className = 'co-chip-status ' + (d.dShip ? 'sent' : 'none');
  shipBox.append(
    addressPicker(
      '🔍 Địa chỉ hoặc link Google Maps…',
      async (qt, id) => {
        data(id).dShip = {
          address: qt.address,
          km: qt.km,
          minutes: qt.minutes,
          fee: qt.fee,
          shop: qt.shop,
          to: qt.to,
          out_of_zone: qt.out_of_zone,
          straight_line: qt.straight_line,
        };
      },
      '📍 Đã chọn địa chỉ giao — tiền ship tính theo km.',
    ),
  );
  if (d.dShip)
    shipBox.append(
      shipTable(d.dShip.address, d.dShip.km, d.dShip.minutes, d.dShip.fee, d.dShip.straight_line),
    );
  if (!shipMapFrame) shipMapFrame = el('div', 'co-map-frame');
  shipBox.append(shipMapFrame);
  updateShipMap(d.dShip);
}
// Tìm địa chỉ giao hàng (OpenStreetMap): gõ ≥ 3 chữ → gợi ý (mọi nước, ưu tiên gần quán) → chọn → tính km từ quán + tiền ship kiểu Grab.
// Bản đồ miễn phí chặn máy chủ web → trình duyệt này lấy giúp các link máy chủ chưa lấy được rồi gửi lại (tối đa 3 lượt)
const MAP_HOSTS = ['photon.komoot.io', 'nominatim.openstreetmap.org', 'router.project-osrm.org'];
async function mapApi(path, params) {
  const fetched = {};
  for (let round = 0; ; round++) {
    const r = await api(path, { method: 'POST', body: JSON.stringify({ ...params, fetched }) });
    if (!r || !Array.isArray(r.need) || !r.need.length || round >= 3) return r;
    await Promise.all(
      r.need
        .filter((u) => MAP_HOSTS.includes(new URL(u).host) && !(u in fetched))
        .map(async (u) => {
          try {
            const res = await fetch(u, { signal: AbortSignal.timeout(10000) });
            fetched[u] = res.ok ? await res.json() : null;
          } catch {
            fetched[u] = null;
          }
        }),
    );
  }
}
function addressPicker(placeholder, onPick, okText) {
  const wrap = el('div', 'co-map-picker');
  const search = input({ type: 'search', placeholder, className: 'co-input co-map-search' });
  const list = el('ul', 'co-map-suggest');
  list.hidden = true;
  let timer = null,
    seq = 0;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    const q = search.value.trim();
    if (q.length < 3) {
      list.hidden = true;
      return;
    }
    timer = setTimeout(async () => {
      const my = ++seq;
      try {
        const rows = await mapApi('/api/v1/inbox/maps/suggest', { q });
        if (my !== seq) return;
        list.replaceChildren();
        if (!Array.isArray(rows) || !rows.length) {
          list.append(el('li', 'empty', rows && rows.error ? rows.error : 'Không tìm thấy địa chỉ phù hợp'));
          list.hidden = false;
          return;
        }
        for (const s of rows) {
          const li = el('li');
          li.append(el('strong', null, s.main), el('small', null, s.secondary));
          li.tabIndex = 0;
          const pick = () =>
            act(
              search,
              async (id) => {
                list.hidden = true;
                say('Đang tính quãng đường…');
                const qt = await mapApi('/api/v1/inbox/maps/quote', {
                  place_id: s.place_id,
                  address: s.address || '',
                });
                if (!qt.address) throw new Error(qt.error || 'Không lấy được địa chỉ.');
                await onPick(qt, id);
              },
              okText,
            );
          li.addEventListener('click', pick);
          li.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') pick();
          });
          list.append(li);
        }
        list.hidden = false;
      } catch (e) {
        say(e.message, true);
      }
    }, 350);
  });
  wrap.append(search, list);
  return wrap;
}
// thẻ giao hàng 3 bước: địa chỉ giao tới → quãng đường từ quán → phí ship (chỉ hiện khi đã có địa chỉ giao)
function shipTable(address, km, minutes, fee, straightLine) {
  const card = el('div', 'co-route');
  const step = (ico, k, v, cls) => {
    const r = el('div', 'co-route-step' + (cls ? ' ' + cls : '')),
      t = el('div', 'co-route-txt');
    t.append(el('small', null, k), el('strong', null, v));
    r.append(el('span', 'co-route-ico', ico), t);
    card.append(r);
  };
  step('📍', 'Giao tới', address);
  step(
    '🛣️',
    'Quãng đường từ quán',
    km != null
      ? km.toLocaleString('vi-VN') +
          ' km' +
          (straightLine ? ' (đường chim bay)' : '') +
          (minutes ? ' · ~' + minutes + ' phút' : '')
      : '— km',
  );
  step(
    '🛵',
    'Phí ship',
    fee == null ? 'Ngoài vùng giao — cần kiểm tra lại với chủ quán' : money(fee),
    'fee' + (fee == null ? ' out-of-zone' : ''),
  );
  return card;
}
