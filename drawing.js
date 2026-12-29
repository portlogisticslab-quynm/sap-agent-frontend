"use strict";
// Đọc bản vẽ PDF: chọn trang, đối chiếu số đọc được với bản vẽ, sửa, rồi xuất file Excel mẫu.
const SIZES = [
  ["Kích thước chung", [["b_ben", "Chiều rộng bến (m)"], ["buoc_khung", "Bước khung chính (m)"], ["n_khung", "Số khung chính của cả phân đoạn"], ["congxon_x", "Công xôn hai đầu phân đoạn (m)"], ["khung_tg", "Có khung trung gian không"]]],
  ["Cao độ", [["z_mat", "Mặt bến"], ["z_cat1", "Cắt cọc, khung chính"], ["z_cat2", "Cắt cọc, khung trung gian"], ["hwl_tk", "Mực nước cao thiết kế"], ["lwl_tk", "Mực nước thấp thiết kế"], ["hwl_kt", "Mực nước cao khai thác"], ["lwl_kt", "Mực nước thấp khai thác"], ["day_ben", "Đáy bến"]]],
  ["Mái dốc gầm bến", [["mai_z", "Cao độ chân mái"], ["mai_y", "Chân mái cách mép biển (m)"], ["mai_m", "Độ dốc 1:m, nhập m"], ["mai_dinh", "Cao độ đỉnh mái"]]]];
const BEAMS = [["DCT", "Dầm cần trục"], ["DD1", "Dầm dọc giữa"], ["DD2", "Dầm dọc mép bờ"], ["Không", "Không có dầm"]];
const FRAMES = ["Khung chính", "Mọi khung", "Khung trung gian"], LEANS = ["Ra biển", "Vào bờ", "Dọc +X", "Dọc −X"], SIDE = { cat: "Mặt cắt ngang", bang: "Mặt bằng cọc" };
let sheet = null, draft = null, pictures = {};

function openDrawing() {
  say(""); show("drawing"); draft = null; sheet = null; forget();
  $("drawview").replaceChildren(); $("drawfile").value = "";
}
function forget() { Object.values(pictures).forEach((u) => URL.revokeObjectURL(u)); pictures = {}; }

async function sendDrawing(file) {
  if (file.size > 95 * 1024 * 1024) throw new Error("File lớn hơn 95 MB. Tách riêng trang mặt bằng và trang mặt cắt thành file nhỏ rồi tải lên.");
  const form = new FormData(); form.append("file", file);
  forget(); draft = null; $("drawview").replaceChildren();
  sheet = await json("/drawings", { method: "POST", body: form });
  const choice = (key) => el("select", { id: "page-" + key }, el("option", { value: 0 }, "Không có"),
    ...sheet.trang.map((p) => el("option", { value: p.trang, selected: p.trang === sheet.goi_y[key] }, `${p.trang}. ${p.ten || (p.co_chu ? "Không rõ tên" : "Không có chữ, có thể là ảnh quét")}`)));
  const button = el("button", { onclick: (e) => busy(e.target, "Đang đọc bản vẽ…", readPages) }, "Đọc bản vẽ"), found = sheet.goi_y.bang || sheet.goi_y.cat;
  $("drawview").replaceChildren(el("div", { className: "card" }, el("h2", {}, sheet.ten || "Bản vẽ"),
    el("p", {}, `File có ${sheet.trang.length} trang. ${found ? "App đã chọn sẵn hai trang có vẻ đúng nhất, anh/chị xem lại." : "App không tìm thấy trang phù hợp, anh/chị chọn giúp."}`),
    el("div", { className: "two" }, el("div", {}, el("label", { htmlFor: "page-bang" }, SIDE.bang), choice("bang")), el("div", {}, el("label", { htmlFor: "page-cat" }, SIDE.cat), choice("cat"))),
    el("div", { className: "row gap" }, button)), el("div", { id: "drawresult" }));
}

async function readPages() {
  const pick = { bang: +$("page-bang").value, cat: +$("page-cat").value };
  const r = await post(`/drawings/${sheet.ma}/read`, pick);
  const item = (x) => ({ ...x, nghi: !x.chac, doc: true });
  draft = { pick, co: r.co, dau: r.dau, ghi_chu: r.ghi_chu, so: {}, truc: r.truc.map(item), hang: r.hang.map(item) };
  for (const [, list] of SIZES) for (const [k] of list) { const x = r.so[k]; draft.so[k] = x ? { x: x.tri, nghi: !x.chac, vi_sao: x.vi_sao, trang: x.trang, o: x.o, doc: true } : { x: null, nghi: false, vi_sao: "", doc: false }; }
  forget();
  for (const k of ["cat", "bang"]) if (pick[k]) pictures[k] = URL.createObjectURL(await (await call(`/drawings/${sheet.ma}/pages/${pick[k]}`)).blob());
  drawCheck();
}

// Số nhập kiểu Việt Nam hoặc kiểu Anh; để trống là chưa có, chữ khác thì giữ nguyên để báo lỗi
function typed(text) { const t = text.trim().replace(/−/g, "-").replace(",", "."); return t === "" ? null : /^[-+]?\d*\.?\d+$/.test(t) ? +t : NaN; }
const written = (x) => x === null || x === undefined ? "" : typeof x === "number" ? String(x).replace(".", ",") : x;

function drawCheck() {
  const stage = el("div", { className: "stage" }), tabs = el("nav", { role: "tablist" }), count = el("p", { className: "alert note" });
  let side = pictures.cat ? "cat" : "bang", zoom = 1, spot = null;
  const recount = () => {
    const all = [...Object.values(draft.so), ...draft.truc, ...draft.hang], n = all.filter((x) => x.nghi).length, miss = SIZES[0][1].concat(SIZES[1][1].slice(0, 2)).filter(([k]) => draft.so[k].x === null).length;
    count.textContent = `${n ? `Còn ${n} chỗ app chưa chắc, tô vàng bên dưới. Sửa số, hoặc bấm Đúng nếu số đã khớp bản vẽ.` : "Không còn chỗ nào tô vàng."}${miss ? ` ${miss} số bắt buộc còn trống.` : ""}`;
  };
  const paint = (jump) => {
    tabs.replaceChildren(...Object.keys(pictures).map((k) => el("button", { role: "tab", "aria-selected": String(k === side), onclick: () => { side = k; spot = null; paint(); } }, `${SIDE[k]}, trang ${draft.pick[k]}`)));
    const [w, h] = draft.co[side], layer = svg("svg", { viewBox: `0 0 ${w} ${h}`, role: "img", "aria-label": `${SIDE[side]} và các vị trí app đã nhận ra` });
    const image = svg("image", { href: pictures[side], width: w, height: h }); layer.append(image);
    const text = (x, y, t) => { const e = svg("text", { x, y, "text-anchor": "middle" }); e.textContent = t; return e; };
    for (const m of draft.dau.filter((m) => m.trang === side)) {
      if (m.loai === "truc") layer.append(svg("line", { x1: m.x, x2: m.x, y1: 0, y2: h, class: "m-axis" }), text(m.x, 26, m.ten));
      else if (m.loai === "ngang") layer.append(svg("line", { x1: 0, x2: w, y1: m.v, y2: m.v, class: "m-axis" }), text(20, m.v - 6, m.ten));
      else if (m.loai === "doc") layer.append(svg("line", { x1: m.v, x2: m.v, y1: 0, y2: h, class: "m-axis" }), text(m.v, 26, m.ten));
      else if (m.loai === "mai") layer.append(svg("line", { x1: m.d[0], y1: m.d[1], x2: m.d[2], y2: m.d[3], class: "m-slope" }));
      else if (m.loai === "coc") layer.append(svg("circle", { cx: m.x, cy: m.y, r: m.r + 3, class: draft.hang[m.hang] && draft.hang[m.hang].xien ? "m-pile m-lean" : "m-pile" }));
    }
    if (spot) layer.append(svg("circle", { cx: spot[0], cy: spot[1], r: 34, class: "m-spot" }));
    layer.setAttribute("class", "zoom" + zoom);
    stage.replaceChildren(layer);
    if (jump && spot) { const f = layer.getBoundingClientRect().width / w; stage.scrollTo(spot[0] * f - stage.clientWidth / 2, spot[1] * f - stage.clientHeight / 2); }
  };
  const look = (x) => { if (x.o && pictures[x.trang]) { side = x.trang; spot = x.o; if (zoom === 1) zoom = 2; paint(true); } };
  // Một ô nhập: sửa là hết nghi ngờ, và nguồn thành "Người dùng nhập"
  const cell = (item, key, options, name) => {
    const change = (v) => { item[key] = v; item.nghi = item.doc = false; const box = input.closest(".doubt"); if (box) box.classList.remove("doubt"); recount(); };
    const input = options ? el("select", { "aria-label": name, onchange: (e) => change(e.target.value || null) }, el("option", { value: "" }, "Chưa có"), ...options.map((o) => [o].flat()).map(([v, t]) => el("option", { value: v, selected: v === item[key] }, t || v)))
      : el("input", { "aria-label": name, value: written(item[key]), inputMode: key === "ten" ? "text" : "decimal", autocomplete: "off", onchange: (e) => { const v = key === "ten" ? e.target.value.trim().toUpperCase() : typed(e.target.value); e.target.classList.toggle("wrong", Number.isNaN(v)); change(v); } });
    return input;
  };
  const why = (item, holder) => {
    const box = el("small", {}, item.vi_sao || "");
    return item.nghi ? el("div", {}, box, el("button", { className: "quiet mini", onclick: (e) => { item.nghi = false; holder().classList.remove("doubt"); e.target.remove(); recount(); } }, "Đúng")) : box;
  };
  const sizes = SIZES.map(([title, list]) => el("fieldset", {}, el("legend", {}, title), ...list.map(([k, name]) => {
    const x = draft.so[k], line = el("div", { className: "size" + (x.nghi ? " doubt" : "") });
    const input = cell(x, "x", k === "khung_tg" ? ["Có", "Không"] : null, name);
    input.onfocus = () => look(x);
    line.append(el("label", {}, name, input), why(x, () => line));
    if (x.x === null) line.append(el("small", {}, "Không thấy trên bản vẽ."));
    return line;
  })));
  const grid = (list, cols, fresh, note) => {
    const body = el("tbody");
    const fill = () => body.replaceChildren(...list.map((item, i) => {
      const tr = el("tr", { className: item.nghi ? "doubt" : "" });
      tr.append(...cols.map(([k, name, options]) => el("td", {}, cell(item, k, options, `${name}, dòng ${i + 1}`))), el("td", {}, note(item), why(item, () => tr)),
        el("td", {}, el("button", { className: "quiet mini", "aria-label": `Bỏ dòng ${i + 1}`, onclick: () => { list.splice(i, 1); fill(); recount(); } }, "Bỏ")));
      return tr;
    }));
    fill();
    return el("div", {}, el("div", { className: "scroll" }, el("table", { className: "fill" }, el("thead", {}, el("tr", {}, ...cols.map(([, n]) => el("th", {}, n)), el("th", {}, "Ghi chú"), el("th", {}))), body)),
      el("button", { className: "quiet mini", onclick: () => { list.push({ ...fresh, nghi: false, doc: false, vi_sao: "" }); fill(); } }, "Thêm dòng"));
  };
  const size = (k) => el("button", { className: "quiet mini", onclick: () => { zoom = k; paint(true); } }, k === 1 ? "Vừa khung" : `Phóng ${k} lần`);
  $("drawresult").replaceChildren(
    el("div", { className: "card" }, el("h2", {}, "Đối chiếu với bản vẽ"), el("p", {}, "Bấm vào một ô ở phần Kích thước để app chỉ chỗ đã đọc số đó. Vòng xanh là cọc thẳng, vòng cam là cọc xiên."), el("div", { className: "row" }, tabs, size(1), size(2), size(4)), stage),
    el("div", { className: "card" }, el("h2", {}, "Số đọc được"), count, el("div", { className: "sizes" }, ...sizes),
      el("h3", {}, "Trục dọc, từ mép biển vào bờ"), grid(draft.truc, [["ten", "Trục"], ["y", "Y từ mép biển (m)"], ["dam", "Dầm dọc", BEAMS]], { ten: "", y: null, dam: "Không" }, () => null),
      el("h3", {}, "Hàng cọc"), el("p", {}, "Lệch Y dương là lệch về phía bờ. Cọc thẳng để trống độ xiên và hướng xiên."),
      grid(draft.hang, [["ten", "Hàng"], ["truc", "Trục", null], ["dx", "Lệch X (m)"], ["dy", "Lệch Y (m)"], ["khung", "Đặt trên", FRAMES], ["xien", "Độ xiên n:1"], ["huong", "Hướng xiên", LEANS], ["d", "D (m)"], ["t", "t (m)"]], { ten: "", truc: "", dx: 0, dy: 0, khung: "Khung chính", xien: null, huong: null, d: null, t: null }, (x) => x.so ? el("small", {}, `${x.so} cọc trên trang`) : null),
      ...(draft.ghi_chu.length ? [el("h3", {}, "App lưu ý"), el("ul", {}, ...draft.ghi_chu.map((t) => el("li", {}, t)))] : []),
      el("p", { className: "alert note" }, "File Excel có hình học ở trên. Địa chất, tải trọng, tàu, vật liệu, kích thước dầm và đài cọc vẫn là số minh họa, anh/chị thay trong Excel rồi nạp lại vào app."),
      el("button", { onclick: (e) => busy(e.target, "Đang xuất…", exportDrawing) }, "Xuất Excel")));
  paint(); recount();
}

async function exportDrawing() {
  if ($("drawresult").querySelector(".wrong")) throw new Error("Có ô nhập không phải là số. Sửa các ô viền đỏ rồi xuất lại.");
  const keep = (x, ...keys) => Object.fromEntries([...keys, "doc", "nghi"].map((k) => [k, x[k] ?? null])), so = Object.entries(draft.so);
  const body = { ten: sheet.ten, so: Object.fromEntries(so.map(([k, x]) => [k, x.x])), doc: so.filter(([, x]) => x.doc).map(([k]) => k), nghi: so.filter(([, x]) => x.nghi).map(([k]) => k),
    truc: draft.truc.map((x) => keep(x, "ten", "y", "dam")), hang: draft.hang.map((x) => keep(x, "ten", "truc", "dx", "dy", "khung", "xien", "huong", "d", "t")), trang_cat: draft.pick.cat, trang_bang: draft.pick.bang };
  const r = await call("/drawings/export", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const url = URL.createObjectURL(await r.blob());
  el("a", { href: url, download: `So-lieu-${(sheet.ten || "ban-ve").replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 60)}.xlsx` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  const left = body.nghi.length + body.truc.concat(body.hang).filter((x) => x.nghi).length;
  say(`Đã xuất file Excel.${left ? ` ${left} chỗ còn tô vàng được ghi "cần kiểm lại" ở cột Nguồn.` : ""} Điền phần còn lại rồi bấm Nạp file Excel ở trang Hồ sơ.`);
}

$("readpdf").onclick = openDrawing;
$("drawback").onclick = () => busy(null, "Đang tải…", home);
$("drawfile").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) busy(null, "Đang tải lên và tìm trang… File lớn có thể mất vài phút.", () => sendDrawing(f)); };
