"use strict";
const $ = (id) => document.getElementById(id);
const api = (window.SAAP_API || "") + "/api";
let token = sessionStorage.getItem("saap") || localStorage.getItem("saap") || "", project = null, tab = "sum", needToken = true, needAdmin = false, version = "", me = null;
// Chỉ để ẩn nút; quyền thật do máy chủ kiểm. me là null khi khách xem mà không đăng nhập
const isAdmin = () => me?.quyen === "Quản trị", mayCreate = () => !!me?.tao_ho_so && !backup;
const mayEdit = () => isAdmin() || !!project?.sua;
const changed = new Map(), page = { input: 0, load: 0, rc: 0, slab: 0, cap: 0, sap: 0, link: 0, env: 0 };   // số liệu sửa chưa lưu; trang đang mở của từng thẻ

// Mọi nội dung đi qua textContent, nên chữ trong file người dùng không thể thành mã
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e && k !== "list" ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids.filter((x) => x !== null && x !== undefined));
  return e;
}
function svg(tag, props = {}, ...kids) {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}
const fmt = (x) => typeof x !== "number" ? (x ?? "") : x.toLocaleString("vi-VN", { maximumFractionDigits: Math.abs(x) >= 1000 ? 0 : Math.abs(x) >= 1 ? 2 : 3 });
// K hiện ba số lẻ, làm tròn xuống, để 1,049 không hiện thành 1,05
const ratio = (k) => (Math.floor(k * 1000 + 1e-9) / 1000).toLocaleString("vi-VN", { minimumFractionDigits: 3 });
const exact = (x) => typeof x === "number" ? x.toLocaleString("vi-VN", { maximumFractionDigits: 6 }) : (x ?? "");
const TONE = { "Đạt": "ok", "Đang dùng": "ok", "Chờ đổi mật khẩu": "warn", "Đã khóa": "bad", "Xong": "ok", "Đang bật": "ok", "Trực tuyến": "ok", "Đang chạy": "warn", "Thiếu dự trữ": "warn", "Chưa kết luận": "warn", "Cảnh báo": "warn", "Giả định": "warn", "Không đạt": "bad", "Lỗi": "bad", "Bị chặn": "bad", "Sai": "bad" };
let timer = 0;                                          // lịch hỏi lại trạng thái máy SAP2000
const state = (s) => el("span", { className: "s s-" + (TONE[s] || "wait") }, s);

function say(text, bad = false) { $("message").textContent = text; $("message").className = bad ? "bad" : ""; }

// Trang mở qua Worker ose-failover, Worker chỉ chờ 5 giây rồi chuyển sang máy dự phòng. Vì vậy dữ liệu gọi thẳng máy chính;
// không tới được thì xem bản sao qua Worker. Lệnh ghi không bao giờ được gửi lại, vì có thể máy chính đã nhận.
let direct = "", backup = false, solver = false, aiOn = false, entry = "cap", mailing = false;          // mailing: máy chủ gửi được mã qua email; entry: cách vào app, "email", "mat_khau" hoặc "cap"; solver: máy chủ có OpenSees; aiOn: quản trị cho dùng AI Agent
function served(r) { backup = r.headers.get("X-Chi-Doc") === "1"; $("backup").hidden = !backup; return r; }
async function hello() {
  const h = await served(await fetch(api + "/health")).json();
  needToken = h.can_ma !== false; needAdmin = h.can_tao_quan_tri === true; version = h.version; solver = h.opensees === true; aiOn = h.ai === true; entry = h.vao || "cap"; mailing = h.gui_ma === true; direct = h.truc_tiep && h.truc_tiep !== location.origin ? h.truc_tiep + "/api" : "";
  $("version").textContent = "Bản " + version;
}
async function reach(path, options) {
  const write = options.method === "POST" && !["/login", "/email"].includes(path), wait = "Máy chủ chính đang mất kết nối nên chưa lưu và chưa tính được. Thử lại sau ít phút.";
  if (backup && write) { await hello(); if (backup) throw new Error(wait); }
  if (direct && !backup) {
    try { return await fetch(direct + path, options); }
    catch (e) { if (write) { await hello(); throw backup ? new Error(wait) : e; } }
  }
  return served(await fetch(api + path, options));
}
setInterval(() => { if (backup) hello().catch(() => {}); }, 30000);
// Thẻ trình duyệt mở từ trước khi app cập nhật vẫn chạy mã cũ: quay lại thẻ thì kiểm tra
document.addEventListener("visibilitychange", async () => {
  if (document.hidden) return;
  const old = version, setup = !$("setup").hidden;
  try { await hello(); } catch { return; }
  if (old && version !== old && !backup) { if (!me) return location.reload(); say(`App đã lên bản ${version}. Lưu việc đang làm rồi bấm F5 để dùng bản mới.`, true); }
  if (setup && !needAdmin) show("login");
});

async function call(path, options = {}) {
  const r = await reach(path, { ...options, headers: { ...options.headers, ...(token ? { authorization: "Bearer " + token } : {}) } });
  if (r.status === 401 && !["/login", "/email", "/setup"].includes(path)) { signOut(); show("login"); }
  if (!r.ok) {
    let d = null;
    try { d = (await r.json()).detail; } catch { /* máy chủ không trả JSON */ }
    throw new Error(d?.loi ? "Số liệu chưa nạp được:\n" + d.loi.map((x) => "• " + x).join("\n") : typeof d === "string" ? d : `Máy chủ báo lỗi ${r.status}.`);
  }
  return r;
}
const json = async (path, options) => (await call(path, options)).json();
const post = (path, body = {}) => json(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

async function busy(button, text, work) {
  if (button) button.disabled = true;
  say(text);
  try { await work(); if ($("message").textContent === text) say(""); }
  catch (e) { say(e instanceof TypeError ? "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại." : e.message, true); }
  finally { if (button) button.disabled = false; }
}
function show(id) { clearTimeout(timer);
  if (id === "login") ask("");
  for (const x of ["login", "setup", "password", "home", "sapbox", "users", "drawing", "project"]) $(x).hidden = x !== id;
  const inside = !["login", "setup"].includes(id), ready = inside && me && !me.phai_doi;
  $("signin").hidden = !inside || !!me || !needToken; $("logout").hidden = !inside || !me || !needToken; $("mypass").hidden = !ready || !me.co_mat_khau || !needToken || backup || id === "password";
  $("machines").hidden = !ready || id === "sapbox"; $("accounts").hidden = !ready || !isAdmin() || !needToken || backup || id === "users";
  $("logout").title = me ? `Đang dùng tài khoản ${me.ten}` : "";
}

// ---- đăng nhập và tài khoản
function signOut() { window.aiLeave?.(); token = ""; me = null; project = null; FIELDS = PAGES = null; sessionStorage.removeItem("saap"); localStorage.removeItem("saap"); }
async function enter(ticket, keep = false) {
  if (ticket) { token = ticket.phien; localStorage.removeItem("saap"); (keep ? localStorage : sessionStorage).setItem("saap", token); }
  me = ticket ? ticket.toi : await json("/me");
  if (me.phai_doi) return askPassword(me.co_mat_khau ? "Đây là mật khẩu tạm do người quản trị cấp. Đặt mật khẩu của riêng mình để vào app." : `App nay cần mật khẩu. Đặt mật khẩu cho ${me.ten} để vào app, lần sau đăng nhập bằng email và mật khẩu này.`);
  await home();
}
// Bước của ô đăng nhập: "" hỏi email, "mat_khau" tài khoản có mật khẩu, "ma" chờ mã đã gửi vào email
let step = "";
function ask(next, fresh = true) {
  step = next;
  $("passbox").hidden = next !== "mat_khau"; $("pass").required = next === "mat_khau"; $("pass").value = "";
  $("codebox").hidden = $("resend").hidden = next !== "ma"; $("code").required = next === "ma"; $("code").value = "";
  $("codehint").textContent = next === "ma" ? `${fresh ? "Đã gửi mã đến" : "Vừa gửi mã đến"} ${$("user").value.trim().toLowerCase()}. ${fresh ? "" : "Dùng mã đó, hoặc chờ 1 phút để lấy mã mới. "}Mã dùng được trong 10 phút. Không thấy thư thì xem mục Thư rác và kiểm tra lại email đã gõ.` : "";
  $("enter").textContent = next ? "Đăng nhập" : "Tiếp tục";
  $("loginhint").textContent = next === "mat_khau" ? "Quên mật khẩu thì liên hệ người quản trị." : next === "ma" ? "" : {
    email: mailing ? "Không cần mật khẩu. App gửi mã 6 số vào email để đăng nhập. Người mới được tạo tài khoản ngay khi nhập đúng mã." : "App chưa gửi được mã qua email. Hiện chỉ tài khoản có mật khẩu đăng nhập được.",
    mat_khau: "Chưa có tài khoản thì gõ email, nhập mã 6 số nhận được rồi đặt mật khẩu. Quên mật khẩu thì liên hệ người quản trị.",
    cap: "Chưa có tài khoản hoặc quên mật khẩu thì liên hệ người quản trị." }[entry];
}
function askPassword(why) { const old = me.co_mat_khau; $("password").reset(); $("ptitle").textContent = $("psave").textContent = old ? "Đổi mật khẩu" : "Đặt mật khẩu"; $("oldbox").hidden = !old; $("pold").required = old; $("pwhy").textContent = why; $("pname").value = me.ten; $("pback").hidden = me.phai_doi; show("password"); }
const same = (a, b) => { if ($(a).value !== $(b).value) throw new Error("Hai lần nhập mật khẩu không giống nhau."); return $(a).value; };

// Chuỗi bí mật chỉ hiện một lần, kèm nút chép
function secret(text, value) {
  const copy = el("button", { type: "button", className: "quiet", onclick: async () => { try { await navigator.clipboard.writeText(value); copy.textContent = "Đã chép"; } catch { say("Trình duyệt không cho chép. Hãy chọn dòng đó và bấm Ctrl+C.", true); } } }, "Chép");
  return el("div", { className: "alert note" }, el("p", {}, text), el("p", {}, code(value)), copy);
}
// Nút phải bấm hai lần mới làm
const sure = (text, work) => el("button", { type: "button", className: "quiet", onclick: (e) => { if (e.target.dataset.sure) return work(e.target); e.target.dataset.sure = "1"; e.target.textContent = "Bấm lần nữa để " + text[0].toLowerCase() + text.slice(1); } }, text);

function openUsers() {
  show("users"); say("");
  const box = el("div", {}, el("p", {}, "Đang tải…")), count = el("div", {}), once = el("div", {});
  const refresh = async () => {
    const [rows, n] = await Promise.all([json("/users"), json("/usage")]);
    count.replaceChildren(...usageView(n));
    box.replaceChildren(table(["Tên đăng nhập", "Họ tên", "Quyền", "Tạo hồ sơ", "Trạng thái", "Ngày tạo", "Vào gần nhất", ""], rows.map((u) => {
      const act = (path, body, text) => (b) => busy(b, text, async () => { const r = await post(`/users/${u.id}${path}`, body); once.replaceChildren(...(r.mat_khau_tam ? [secret(`Mật khẩu tạm mới của ${u.ten}, chỉ hiện một lần này. Người dùng phải đổi khi đăng nhập:`, r.mat_khau_tam)] : [])); await refresh(); });
      const may = el("input", { type: "checkbox", checked: u.tao_ho_so, "aria-label": `Cho ${u.ten} tạo hồ sơ` });
      may.onchange = () => act("", { tao_ho_so: may.checked }, "Đang đổi quyền…")(may);
      return [u.ten, u.ho_ten, u.quyen, u.quyen === "Quản trị" ? "Có" : may, state(u.khoa ? "Đã khóa" : u.phai_doi ? "Chờ đổi mật khẩu" : u.co_mat_khau ? "Đang dùng" : "Chỉ email"), when(u.luc), u.vao ? dayOf(u.vao) : "", u.id === me.id ? "Tài khoản của anh/chị" : el("div", { className: "row" },
        u.khoa ? el("button", { type: "button", className: "quiet", onclick: (e) => act("", { khoa: false }, "Đang mở khóa…")(e.target) }, "Mở khóa") : sure("Khóa", act("", { khoa: true }, "Đang khóa…")),
        sure("Đặt lại mật khẩu", act("/reset", {}, "Đang đặt lại…")),
        u.quyen === "Quản trị" ? sure("Bỏ quyền quản trị", act("", { quyen: "Người dùng" }, "Đang đổi quyền…")) : sure("Cho làm quản trị", act("", { quyen: "Quản trị" }, "Đang đổi quyền…")))];
    })));
  };
  const name = el("input", { id: "uname", required: true, maxLength: 64, autocapitalize: "none", spellcheck: false, autocomplete: "off", placeholder: "Ví dụ: nguyenvana" }), full = el("input", { id: "ufull", maxLength: 200, autocomplete: "off" });
  const role = el("select", { id: "urole" }, el("option", {}, "Người dùng"), el("option", {}, "Quản trị"));
  const field = (label, input) => el("div", { className: "grow" }, el("label", { htmlFor: input.id }, label), input);
  const form = el("form", { onsubmit: (e) => { e.preventDefault(); busy(form.querySelector("button"), "Đang tạo tài khoản…", async () => {
    const u = await post("/users", { ten: name.value, ho_ten: full.value, quyen: role.value });
    once.replaceChildren(secret(`Đã tạo tài khoản ${u.ten}. Mật khẩu tạm chỉ hiện một lần này, gửi riêng cho người dùng. Họ phải đổi khi đăng nhập:`, u.mat_khau_tam));
    form.reset(); await refresh(); }); } }, el("div", { className: "row" }, field("Tên đăng nhập, không dấu", name), field("Họ tên", full), field("Quyền", role)), el("p", {}), el("button", {}, "Tạo tài khoản"));
  $("usersview").replaceChildren(
    el("p", {}, "Người dùng tạo và nạp Excel được hồ sơ của mình, chỉ thấy hồ sơ của mình và hồ sơ mẫu. Bỏ dấu ở cột Tạo hồ sơ thì người đó chỉ còn xem và tính. Quản trị thấy và làm được mọi việc. Người không có tài khoản chỉ xem và tính hồ sơ mẫu."),
    once, count, el("h3", {}, "Danh sách tài khoản"), box, el("h3", {}, "Cấp tài khoản có mật khẩu"), form,
    el("h3", {}, "AI Agent"), el("p", {}, "Khi bật, người có tài khoản thấy thẻ AI Agent trong hồ sơ và tự dùng API key của mình. Khách không thấy thẻ này. App không giữ key của ai."), aiSwitch());
  busy(null, "Đang tải…", refresh);
}
const dayOf = (x) => x.split("-").reverse().join("/"), WAYS = { email: "Email và mã 6 số, không cần mật khẩu", mat_khau: "Tự tạo bằng email, phải đặt mật khẩu", cap: "Chỉ tài khoản do quản trị cấp" };
const over = (n) => `Đã vượt mức trung bình ${n.nguong_ngay} người mỗi ngày hoặc ${n.nguong_thang} người trong 30 ngày.`;
// Số người dùng và cách vào app
function usageView(n) {
  const way = el("select", { id: "way" }, ...Object.entries(WAYS).map(([k, t]) => el("option", { value: k }, t)));
  way.value = n.che_do;
  const apply = el("button", { type: "button", className: "quiet", onclick: () => busy(apply, "Đang lưu…", async () => { entry = (await post("/signin-mode", { che_do: way.value })).che_do; openUsers(); }) }, "Áp dụng");
  const ways = { email: "App gửi mã 6 số vào email, đúng mã thì vào được và có quyền người dùng.", mat_khau: "Người chỉ có email phải đặt mật khẩu ngay ở lần dùng tới. Hồ sơ của họ giữ nguyên.", cap: "Người mới không tự tạo tài khoản được. Người chỉ có email phải nhờ quản trị đặt lại mật khẩu." };
  const what = el("p", { className: "soft" }, ways[n.che_do]);
  way.onchange = () => { what.textContent = ways[way.value]; };
  return [el("h3", {}, "Số người dùng"),
    ...(n.vuot ? [el("div", { className: "alert" }, over(n) + (n.che_do === "email" ? " Anh/chị có thể chuyển sang cần mật khẩu ở mục dưới." : ""))] : []),
    el("p", {}, `30 ngày gần nhất: ${n.nguoi_30} người khác nhau, trung bình ${fmt(n.tb_ngay)} người mỗi ngày. Bắt đầu đếm từ ${dayOf(n.tu_ngay)}, không tính quản trị và khách.${n.so_ngay < 7 ? " Cần đủ 7 ngày mới so số trung bình với ngưỡng." : ""}`),
    table(["Tháng", "Số người dùng", "Trung bình mỗi ngày", "Tài khoản mới"], n.thang.map((x) => [x.thang, x.nguoi, x.tb_ngay, x.moi])),
    el("details", {}, el("summary", {}, "Từng ngày, 14 ngày gần nhất"), table(["Ngày", "Số người dùng"], n.ngay.map((x) => [dayOf(x.ngay), x.nguoi]))),
    el("h3", {}, "Cách vào app"), el("div", { className: "row" }, el("div", { className: "grow" }, el("label", { htmlFor: "way" }, "Người dùng vào app bằng"), way), apply), what,
    el("p", { className: "soft" }, "Tài khoản đã có mật khẩu, trong đó có mọi quản trị, luôn phải nhập mật khẩu.")];
}
// Công tắc chung của AI Agent
function aiSwitch() {
  const box = el("input", { type: "checkbox", checked: aiOn });
  box.onchange = () => busy(box, "Đang lưu…", async () => { try { aiOn = (await post("/ai", { bat: box.checked })).bat; } finally { box.checked = aiOn; } say(aiOn ? "Đã cho phép dùng AI Agent." : "Đã tắt AI Agent cho toàn app."); });
  return el("label", { className: "check" }, box, "Cho phép dùng AI Agent");
}

async function save(path, name) {
  const url = URL.createObjectURL(await (await call(path)).blob());
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function table(cols, rows) {
  const num = cols.map((_, i) => rows.some((r) => typeof r[i] === "number") && rows.every((r) => r[i] === null || r[i] === undefined || typeof r[i] === "number"));
  return el("div", { className: "scroll" }, el("table", {},
    el("thead", {}, el("tr", {}, ...cols.map((c, i) => el("th", { className: num[i] ? "n" : "" }, c)))),
    el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((x, i) => el("td", { className: num[i] ? "n" : "" }, x instanceof Node ? x : /^K( |$)/.test(cols[i]) && typeof x === "number" ? ratio(x) : String(fmt(x)))))))));
}
const pick = (rows, ...keys) => rows.map((r) => keys.map((k) => k === "trang_thai" || k === "muc" ? state(r[k]) : r[k]));

let FIELDS = null, PAGES = null;                        // tên, đơn vị, ghi chú của số liệu; lấy từ file mẫu
async function home() {
  if (!FIELDS) { const f = await json("/fields"); FIELDS = f.so_lieu; PAGES = f.trang; }
  const rows = await json("/projects"), admin = isAdmin();
  $("fresh").hidden = !mayCreate(); $("listname").textContent = me ? "Hồ sơ" : "Hồ sơ mẫu";
  $("hint").hidden = mayCreate(); $("hint").textContent = backup ? "Máy dự phòng không nhận hồ sơ mới." : me ? "Tài khoản này xem và tính được, chưa được cấp quyền tạo hồ sơ. Liên hệ người quản trị nếu cần." : "Anh/chị đang xem không đăng nhập: mở, tính và tải kết quả hồ sơ mẫu được. Đăng nhập" + (entry === "email" ? " bằng email, không cần mật khẩu, " : " ") + "để tạo hồ sơ của mình và nạp file Excel.";
  show("home");
  $("busyhint").hidden = !(admin && needToken && !backup && entry !== "cap" && !mailing); $("busyhint").textContent = "App chưa có tài khoản gửi thư nên người dùng chưa đăng nhập bằng email được. Chạy cai-gui-thu.sh trên máy chủ.";
  if (admin && needToken && !backup && entry === "email" && mailing) json("/usage").then((n) => { $("busyhint").hidden = !n.vuot; $("busyhint").textContent = over(n) + " Mở Quản lý tài khoản để chuyển sang cần mật khẩu."; }).catch(() => {});
  $("list").replaceChildren(rows.length ? table(["Tên", "Phiên bản", ...(admin && needToken ? ["Người tạo"] : []), "Ngày tạo", ""], rows.map((p) => [me && p.mau ? el("span", {}, p.ten, " ", el("span", { className: "badge" }, "Hồ sơ mẫu")) : p.ten, p.phien_ban, ...(admin && needToken ? [p.nguoi_tao || "Quản trị"] : []), new Date(p.luc).toLocaleString("vi-VN"),
    el("div", { className: "row" }, el("button", { className: "quiet", onclick: (e) => busy(e.target, "Đang mở…", () => load(p.id)) }, "Mở"),
      ...(admin && needToken && !backup ? [el("button", { className: "quiet", onclick: (e) => busy(e.target, "Đang lưu…", async () => { await post(`/projects/${p.id}/sample`, { mau: !p.mau }); await home(); }) }, p.mau ? "Bỏ hồ sơ mẫu" : "Đặt làm hồ sơ mẫu")] : []), ...(p.xoa ? [remover(p)] : []))]))
    : el("p", {}, mayCreate() ? "Chưa có hồ sơ nào. Nạp file Excel để bắt đầu." : "Chưa có hồ sơ mẫu nào. Liên hệ người quản trị."));
}
// Xóa không lấy lại được nên phải bấm hai lần; không bấm tiếp thì nút tự trở về
function remover(p) {
  const b = el("button", { className: "quiet", "aria-label": `Xóa hồ sơ ${p.ten}` }, "Xóa");
  let wait = 0;
  const rest = () => { clearTimeout(wait); wait = 0; b.textContent = "Xóa"; b.classList.remove("danger"); };
  b.onclick = () => {
    if (!wait) { b.textContent = "Bấm lần nữa để xóa hẳn"; b.classList.add("danger"); wait = setTimeout(rest, 6000); return say(`Xóa "${p.ten}" sẽ mất mọi phiên bản và kết quả, không lấy lại được.${p.mau ? " Đây là hồ sơ mẫu, khách cũng sẽ không thấy nữa." : ""}`, true); }
    rest();
    busy(b, "Đang xóa…", async () => { await post(`/projects/${p.id}/delete`); await home(); say(`Đã xóa hồ sơ "${p.ten}".`); });
  };
  return b;
}
function openProject(p) { project = p; changed.clear(); show("project"); draw(); }   // không đặt tên là open, vì sẽ che mất window.open
const compute = async () => openProject(await json(`/projects/${project.id}/run`, { method: "POST" }));
// Kết quả của bản app cũ có cấu trúc khác, nên mở ra là tính lại; số liệu không đổi
async function load(id) {
  const p = await json("/projects/" + id), old = p.lan_chay && p.lan_chay.phien_ban_app !== version;
  if (old) p.lan_chay = null;
  openProject(p);
  if (old && backup) say("Kết quả của hồ sơ này do bản app cũ tính. Máy dự phòng không tính lại được.", true);
  else if (old) { say("Đang tính lại bằng bản app mới…"); await compute(); say("Đã tính lại bằng bản app mới. Số liệu của hồ sơ giữ nguyên."); }
}

const TABS = { sum: "Tổng hợp", input: "Số liệu", plan: "Mặt bằng", load: "Tải trọng", combo: "Tổ hợp", rc: "Cốt thép", slab: "Bản mặt bến", cap: "Sức chịu tải cọc", pile: "Kiểm tra cọc", sap: "Mô hình và nội lực", env: "Biểu đồ bao nội lực", opt: "Tính tối ưu", step: "Các bước" };
const NEEDS = { sum: "S10", plan: "S2", load: "S4", combo: "S5", rc: "S8", slab: "S8B", cap: "S9A", pile: "S9", sap: "S6" };

function draw() {
  clearTimeout(timer);
  $("name").textContent = project.ten;
  $("meta").textContent = `Phiên bản ${project.phien_ban}. ${project.ghi_chu}. ${new Date(project.luc).toLocaleString("vi-VN")}`;
  $("export").disabled = $("report").disabled = !project.lan_chay; $("refilebox").hidden = !mayEdit() || backup;
  if (tab === "ai" && !(aiOn && me)) tab = "sum";
  $("tabs").replaceChildren(...Object.entries(TABS).filter(([k]) => k !== "ai" || aiOn && me).map(([k, t]) => el("button", { role: "tab", "aria-selected": String(k === tab), onclick: () => { tab = k; draw(); } }, t)));
  const run = project.lan_chay, need = NEEDS[tab];
  if (!["input", "opt", "ai"].includes(tab) && !run) return $("view").replaceChildren(el("p", {}, "Phiên bản này chưa tính. Bấm Tính để có kết quả."));
  // Nguồn lực đang chọn bị lỗi thì cho đổi nguồn ngay tại đây
  const v = project.so_lieu.v, stuck = tab === "load" && run && !run.results.S4 ? [["nguon_va", "Phản lực đệm (kN)", [v.dem_r, v.dem_loai], run.log.berthing], ["nguon_neo", "Lực lên một bích (kN)", [null, "Bảng lực neo trong file số liệu"], run.log.mooring]].filter(([k]) => v[k] !== "Hồ sơ") : [];
  if (need && !run.results[need]) return $("view").replaceChildren(...stuck.map(([k, t, file, log]) => source(k, t, file, null, log)), el("p", { className: "s-bad" }, run.log[need] ? `Chưa có kết quả bước ${need}: ${run.log[need].ghi_chu}` : `Kết quả này chạy trước khi app có bước ${need}. ${mayEdit() ? "Bấm Tính để tính lại." : "Chủ hồ sơ cần bấm Tính để tính lại."}`), ...VIEW.step(run.log));
  try { $("view").replaceChildren(...VIEW[tab](tab === "step" ? run.log : ["input", "opt", "ai"].includes(tab) ? null : run.results[need], run)); }
  catch (e) { $("view").replaceChildren(el("p", { className: "s-bad" }, `Không hiện được thẻ này (${e.message}). Bấm Tính để tính lại; nếu vẫn lỗi, gửi dòng này cho người phát triển.`)); }
}

// Danh sách trang bên trong một thẻ
function pages(key, names, body) {
  const box = el("div", { className: "page" }), nav = el("div", { className: "pages", role: "tablist" });
  const go = (i) => { page[key] = i; [...nav.children].forEach((b, k) => b.setAttribute("aria-selected", String(k === i))); box.replaceChildren(...body(i)); };
  nav.append(...names.map((n, i) => el("button", { role: "tab", onclick: () => go(i) }, ...[n].flat())));
  go(Math.min(page[key], names.length - 1));
  return el("div", { className: "split" }, nav, box);
}

const choose = (code, value) => el("select", { className: "edit", "aria-label": code }, ...FIELDS[code].chon.map((x) => el("option", { value: x, selected: x === value }, x)));
const setValues = (values) => post(`/projects/${project.id}/values`, { values });

// Biểu đồ N–M: pts là [N, M], dots là các điểm {N, M}
function nm(pts, dots, label) {
  const W = 600, H = 360, mx = Math.max(...pts.map((p) => p[1]), ...dots.map((x) => x.M)) * 1.1, lo = Math.min(...pts.map((p) => p[0])), hi = Math.max(...pts.map((p) => p[0]));
  const X = (m) => 60 + m / mx * (W - 80), Y = (n) => 20 + (hi - n) / (hi - lo) * (H - 50);
  const c = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": label }, svg("line", { x1: 60, x2: 60, y1: 20, y2: H - 30, class: "axis" }), svg("line", { x1: 60, x2: W - 20, y1: Y(0), y2: Y(0), class: "axis" }),
    svg("polyline", { points: pts.map((p) => X(p[1]) + "," + Y(p[0])).join(" "), class: "curve" }), ...dots.map((x) => svg("circle", { cx: X(x.M), cy: Y(x.N), r: 4, class: "pt" })));
  for (const [x, y, t] of [[4, 24, fmt(Math.round(hi))], [4, Y(0) + 4, "0 kN"], [4, H - 32, fmt(Math.round(lo))], [W - 130, H - 8, `M đến ${fmt(Math.round(mx))} kNm`]]) { const l = svg("text", { x, y }); l.textContent = t; c.append(l); }
  return c;
}

// ---- Biểu đồ bao nội lực
const beamName = (t) => t === "DN" ? "Dầm ngang" : `${t.startsWith("DCT") ? "Dầm cần trục" : "Dầm dọc"} ${t.slice(t.indexOf("-") + 1)}`;
const ticks = (lo, hi, n) => { const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), d = [1, 2, 5, 10].find((k) => k * p >= raw) * p, out = []; for (let x = Math.ceil(lo / d) * d; x <= hi + 1e-9; x += d) out.push(Math.round(x * 1e6) / 1e6); return out; };
const mark = (x, y, t, props = {}) => { const e = svg("text", { x, y, ...props }); e.textContent = t; return e; };
const whole = (x) => fmt(Math.round(x) || 0).replace("-", "−");
const legend = () => el("p", { className: "legend" }, el("span", { className: "key uls" }), "ULS, lớn nhất của mọi tổ hợp cực hạn", el("span", { className: "key sls" }), "SLS");
// Trị lớn nhất, nhỏ nhất và chỗ xảy ra
const peak = (line, state, key, sign) => { const v = line[state][key]; let k = 0; v.forEach((x, i) => { if (x * sign > v[k] * sign) k = i; }); return [v[k], line.s[k]]; };

// Bao dọc dầm. down: trị dương vẽ xuống dưới, để mô men nằm về phía thớ căng
function beamChart(line, q, unit, axis, supports, down) {
  const W = 1000, H = 300, L = 66, R = 14, T = 16, B = 34, lo = line.uls[q + "_min"], hi = line.uls[q + "_max"], s = line.s, end = s[s.length - 1];
  const top = Math.max(...hi, 0) * 1.12 || 1, low = Math.min(...lo, 0) * 1.12, X = (x) => L + (x - s[0]) / (end - s[0]) * (W - L - R), Y = (v) => down ? T + (v - low) / (top - low) * (H - T - B) : T + (top - v) / (top - low) * (H - T - B);
  const path = (v) => v.map((y, i) => `${X(s[i]).toFixed(1)},${Y(y).toFixed(1)}`), c = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "env", role: "img", "aria-label": `Bao ${q === "M" ? "mô men" : "lực cắt"} dọc ${beamName(line.ten).toLowerCase()}` });
  for (const v of ticks(low, top, 6)) c.append(svg("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: "grid" }), mark(L - 6, Y(v) + 4, whole(v), { "text-anchor": "end" }));
  for (const x of ticks(s[0], end, 10)) c.append(mark(X(x), H - 8, fmt(x), { "text-anchor": "middle" }));
  c.append(svg("polygon", { points: [...path(hi), ...path(lo).reverse()].join(" "), class: "band" }), svg("line", { x1: L, x2: W - R, y1: Y(0), y2: Y(0), class: "axis" }));
  for (const k of ["_min", "_max"]) c.append(svg("polyline", { points: path(line.uls[q + k]).join(" "), class: "uls" }), svg("polyline", { points: path(line.sls[q + k]).join(" "), class: "sls" }));
  for (const x of supports) c.append(svg("path", { d: `M${X(x)} ${Y(0)}l-4 8h8z`, class: "support" }));
  for (const [k, sign] of [["_max", 1], ["_min", -1]]) { const [v, x] = peak(line, "uls", q + k, sign), under = down === (sign > 0); c.append(svg("circle", { cx: X(x), cy: Y(v), r: 4, class: "top" }), mark(Math.min(Math.max(X(x), L + 24), W - R - 24), Y(v) + (under ? 17 : -8), whole(v), { "text-anchor": "middle", class: "value" })); }
  const at = svg("line", { y1: T, y2: H - B, class: "cursor", visibility: "hidden" }), read = el("p", { className: "read" }, `Rê chuột hoặc chạm vào hình để xem trị số tại từng điểm.`);
  c.append(at);
  c.addEventListener("pointermove", (e) => {
    const box = c.getBoundingClientRect(), x = s[0] + ((e.clientX - box.left) / box.width * W - L) / (W - L - R) * (end - s[0]);
    let k = 0; s.forEach((v, i) => { if (Math.abs(v - x) < Math.abs(s[k] - x)) k = i; });
    const same = s.map((v, i) => i).filter((i) => s[i] === s[k]), get = (st) => `${whole(Math.min(...same.map((i) => line[st][q + "_min"][i])))} đến ${whole(Math.max(...same.map((i) => line[st][q + "_max"][i])))}`;
    at.setAttribute("x1", X(s[k])); at.setAttribute("x2", X(s[k])); at.setAttribute("visibility", "visible");
    read.textContent = `${axis} = ${fmt(s[k])} m. ULS: ${get("uls")} ${unit}. SLS: ${get("sls")} ${unit}.`;
  });
  return el("div", {}, el("div", { className: "scroll" }, c), read);
}

// Bao dọc cọc: ba hình cạnh nhau, chung trục cao độ
function pileChart(line, ground) {
  const P = 300, H = 440, L = 62, T = 40, B = 34, z = line.s, zt = Math.max(...z), zb = Math.min(...z), Y = (v) => T + (zt - v) / (zt - zb) * (H - T - B);
  const show = [["N", "N (kN, nén dương)", ["N_min", "N_max"]], ["M", "M (kNm)", ["M"]], ...(line.uls.V ? [["V", "V (kN)", ["V"]]] : [])], W = L + show.length * P;
  const c = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "env", role: "img", "aria-label": `Bao nội lực dọc cọc hàng ${line.ten}` });
  c.style.maxWidth = `${W}px`; c.style.minWidth = `${Math.min(W, 640)}px`;
  for (const v of ticks(zb, zt, 7)) c.append(svg("line", { x1: L, x2: W - 10, y1: Y(v), y2: Y(v), class: "grid" }), mark(L - 6, Y(v) + 4, fmt(v).replace("-", "−"), { "text-anchor": "end" }));
  c.append(mark(4, 16, "Cao độ (mCD)"));
  if (ground < zt && ground > zb) c.append(svg("line", { x1: L, x2: W - 10, y1: Y(ground), y2: Y(ground), class: "ground" }), mark(W - 12, Y(ground) - 5, `Mặt đất ${fmt(ground).replace("-", "−")}`, { "text-anchor": "end" }));
  show.forEach(([, title, keys], n) => {
    const x0 = L + n * P + 14, x1 = x0 + P - 44, all = keys.flatMap((k) => line.uls[k]), hi = Math.max(...all, 0) * 1.1 || 1, lo = Math.min(...all, 0) * 1.1, X = (v) => x0 + (v - lo) / (hi - lo) * (x1 - x0), path = (v) => v.map((y, i) => `${X(y).toFixed(1)},${Y(z[i]).toFixed(1)}`);
    c.append(mark((x0 + x1) / 2, 16, title, { "text-anchor": "middle", class: "value" }), svg("polygon", { points: [...path(line.uls[keys[keys.length - 1]]), ...(keys[1] ? path(line.uls[keys[0]]).reverse() : [`${X(0)},${Y(zb)}`, `${X(0)},${Y(zt)}`])].join(" "), class: "band" }),
      svg("line", { x1: X(0), x2: X(0), y1: T, y2: H - B, class: "axis" }));
    for (const v of ticks(lo, hi, 4)) c.append(mark(X(v), H - 12, whole(v), { "text-anchor": "middle" }));
    for (const k of keys) c.append(svg("polyline", { points: path(line.uls[k]).join(" "), class: "uls" }), svg("polyline", { points: path(line.sls[k]).join(" "), class: "sls" }));
  });
  return el("div", { className: "scroll" }, c);
}

// ---- Bản mặt bến
const SIDES = ["Dọc bến, thớ dưới", "Dọc bến, thớ trên", "Ngang bến, thớ dưới", "Ngang bến, thớ trên"];
const BLUES = ["#cce3fd", "#b6d5f8", "#9dc8f7", "#84b9f3", "#6aabf1", "#519ced", "#338ced", "#257de0", "#2370cd", "#1b64be", "#1757ac", "#0f4a96", "#0e3d7e"];
// Bản đồ mô men: Y ngang bến theo phương ngang, X dọc bến theo phương đứng. Bốn hình chung một thang màu
function slabMap(g, k) {
  const m = g.ban_do, edges = (t) => [t[0], ...t.slice(1).map((x, i) => (x + t[i]) / 2), t[t.length - 1]], ex = edges(m.x), ey = edges(m.y), top = Math.max(...m.M.flat(2).filter((q) => q !== null));
  const L = 46, W = 1000, T = 12, B = 40, z = (W - L - 10) / (ey[ey.length - 1] - ey[0]), H = (ex[ex.length - 1] - ex[0]) * z + T + B, X = (y) => L + (y - ey[0]) * z, Y = (x) => T + (x - ex[0]) * z, shade = (q) => Math.min(Math.floor(Math.max(q, 0) / top * BLUES.length), BLUES.length - 1);
  const c = svg("svg", { viewBox: `0 0 ${W} ${H.toFixed(1)}`, class: "env", role: "img", "aria-label": `Mô men bản trên mặt bằng, thép ${SIDES[k].toLowerCase()}` });
  m.M[k].forEach((row, i) => {                         // gộp các ô liền nhau cùng màu cho nhẹ trang
    for (let j = 0; j < row.length;) { const s = row[j] === null ? -1 : shade(row[j]); let e = j + 1; while (e < row.length && (row[e] === null ? -1 : shade(row[e])) === s) e++; c.append(svg("rect", { x: X(ey[j]).toFixed(1), y: Y(ex[i]).toFixed(1), width: (X(ey[e]) - X(ey[j]) + .4).toFixed(1), height: (Y(ex[i + 1]) - Y(ex[i]) + .4).toFixed(1), fill: s < 0 ? "#c9ced2" : BLUES[s] })); j = e; }
  });
  for (const v of ticks(0, ey[ey.length - 1], 10)) c.append(mark(X(v), H - 22, fmt(v), { "text-anchor": "middle" }));
  for (const v of ticks(0, ex[ex.length - 1], 5)) c.append(mark(L - 6, Y(v) + 4, fmt(v), { "text-anchor": "end" }));
  c.append(mark(L, H - 5, "Y (m), từ mép biển vào bờ. Trục đứng là X (m), từ đầu phân đoạn"));
  const own = g.kiem_tra.filter((r, i) => i % 4 === k), worst = own.reduce((a, b) => b.M > a.M ? b : a);
  if (worst.x <= ex[ex.length - 1]) c.append(svg("circle", { cx: X(worst.y), cy: Y(worst.x), r: 6, class: "spot" }));
  const read = el("p", { className: "read" }, `Lớn nhất ${whole(worst.M)} kNm/m tại X = ${fmt(worst.x)} m, Y = ${fmt(worst.y)} m${worst.x <= ex[ex.length - 1] ? " (vòng tròn cam)" : ", ngoài phạm vi hình"}. Rê chuột hoặc chạm vào hình để xem từng điểm.`);
  const near = (t, v) => t.reduce((a, x, i) => Math.abs(x - v) < Math.abs(t[a] - v) ? i : a, 0);
  c.addEventListener("pointermove", (e) => {
    const b = c.getBoundingClientRect(), i = near(m.x, ((e.clientY - b.top) / b.height * H - T) / z + ex[0]), j = near(m.y, ((e.clientX - b.left) / b.width * W - L) / z + ey[0]), q = m.M[k][i][j];
    read.textContent = `X = ${fmt(m.x[i])} m, Y = ${fmt(m.y[j])} m: ${q === null ? "trên dầm" : `${whole(q)} kNm/m`}.`;
  });
  const scale = el("p", { className: "legend" }, "0", el("span", { className: "ramp" }, ...BLUES.map((h) => { const s = el("span", {}); s.style.background = h; return s; })), `${whole(top)} kNm/m`, el("span", { className: "ramp" }, (() => { const s = el("span", {}); s.style.background = "#c9ced2"; return s; })()), "dầm");
  return el("div", {}, scale, el("div", { className: "scroll" }, c), read);
}

function slabView(g) {
  const v = project.so_lieu.v, o = g.mo_hinh, f = (t) => el("p", { className: "soft" }, t), names = Object.keys(g.kiem_tra[0].M_nguon), notes = g.ghi_chu.length ? [el("div", { className: "alert note" }, ...g.ghi_chu.map((t) => el("p", {}, t)))] : [];
  const check = () => [el("h2", {}, "Uốn và nứt"), ...notes,
    el("p", {}, "Mô men lớn nhất tại mép dầm, cho dải bản rộng 1 m. Thép dọc bến là thanh chạy dọc bến."),
    table(["Vùng, phương thép, thớ căng", ...names.map((n) => `M, ${n.toLowerCase()}`), "M ULS (kNm/m)", "Thép", "As cần (mm²/m)", "As đặt (mm²/m)", "K uốn", "wk (mm)", "K nứt"], g.kiem_tra.map((r) => [`${r.vung}, ${r.phuong.toLowerCase()}, thớ ${r.tho.toLowerCase()}`, ...names.map((n) => Math.round(r.M_nguon[n])), Math.round(r.M), r.thep, r.As_req, r.As, r.K_uon, r.wk, r.K_nut])),
    el("h3", {}, "Vị trí mô men lớn nhất"), table(["Vùng, phương thép, thớ căng", "Vị trí", "Tải khống chế", "X (m)", "Y (m)"], g.kiem_tra.map((r) => [`${r.vung}, ${r.phuong.toLowerCase()}, thớ ${r.tho.toLowerCase()}`, r.vi_tri, r.nguon, r.x, r.y])),
    f("Nứt tính với tổ hợp tựa thường xuyên. Theo tiêu chuẩn, xe có ψ2 = 0 nên chỉ bản thân và một phần tải hàng hóa gây nứt lâu dài.")];
  const map = () => { const box = el("div", {}), s = el("select", { className: "edit", "aria-label": "Phương thép và thớ căng" }, ...SIDES.map((t, i) => el("option", { value: i }, t))); s.onchange = () => box.replaceChildren(slabMap(g, +s.value)); s.onchange(); return [el("h2", {}, "Biểu đồ màu mô men ULS"), el("p", {}, "Thép tính cho: ", s), box, f("Mỗi điểm là trị lớn nhất của mọi cách xếp hàng và mọi vị trí xe, nên các trị không xảy ra cùng lúc. Hình vẽ các nhịp đầu phân đoạn; các nhịp sau lặp lại như nhịp giữa.")]; };
  const punch = () => [el("h2", {}, "Chọc thủng do bánh xe"), ...(g.choc_thung.length ? [el("p", {}, "Kiểm từng bánh và cụm bánh gần nhau, theo EN 1992-1-1 mục 6.4, bản không có thép chịu cắt."), table(["Xe", "Cụm bánh", "V thiết kế (kN)", "d (mm)", "u1 (mm)", "vEd tại u1 (MPa)", "vRd,c (MPa)", "vEd tại mép (MPa)", "vRd,max (MPa)", "K"], pick(g.choc_thung, "xe", "cum", "V", "d", "u1", "vEd", "vRdc", "vEd0", "vRdmax", "K"))] : [el("p", {}, "Không có xe trên bản.")])];
  const model = () => [el("h2", {}, "Mô hình và tải trọng"),
    el("ul", {}, ...[`Tấm mỏng Kirchhoff dày ${fmt(g.t_ban * 1000)} mm, lưới tối đa ${fmt(o.luoi)} m, ${fmt(o.nut)} nút, tách khỏi mô hình 3D.`, "Dầm là gối cứng: chưa xét võng của dầm và lún cọc.", "Tải hàng hóa xếp theo từng ô để tìm cách xếp bất lợi nhất.",
      g.vung_xe ? `Xe chạy trong khoảng Y = ${fmt(g.vung_xe[0])} đến ${fmt(g.vung_xe[1])} m, xét ${fmt(o.so_vi_tri)} vị trí. Hệ số động ${fmt(v.ban_dong)}, hệ số tải trọng ${fmt(v.ban_gamma)}.` : "Không có xe trên bản.", "Mô men tính thép đã cộng phần xoắn theo Wood-Armer.", "Chưa xét: sóng đẩy nổi, nhiệt độ, bánh cần trục, lực cắt một phương của bản."].map((t) => el("li", {}, t))),
    el("h3", {}, "Xe chở container (tải trục tĩnh)"), table(["Xe", "Trục", "Cách trục trước (m)", "Tải trục (kN)", "Số bánh", "Áp lực vệt (kN/m²)"], pick(g.xe, "truck", "axle", "at", "load", "wheels", "pressure")), f("Đổi xe, hệ số và thép bản ở thẻ Số liệu, trang Bản mặt bến, hoặc trong sheet 17 của file Excel.")];
  return [pages("slab", ["Uốn và nứt", "Biểu đồ màu mô men", "Chọc thủng", "Mô hình và tải trọng"], (i) => [el("div", { className: "wrap" }, ...[check, map, punch, model][i]())])];
}

function envelopes(run) {
  const s7 = run.results.S7 || {}, lines = s7.lines || [], piles = lines.filter((x) => x.loai === "coc"), beams = lines.filter((x) => x.loai === "dam"), g = run.results.S2;
  const go = el("button", { onclick: () => { tab = "sap"; draw(); } }, "Mở thẻ Mô hình và nội lực");
  if (!s7.nguon || s7.nguon === "Hồ sơ") return [el("p", {}, "Chưa có biểu đồ, vì hồ sơ này chưa có kết quả mô hình. Tính bằng OpenSees hoặc SAP2000 rồi quay lại thẻ này."), go];
  if (!lines.length) return [el("p", {}, `Kết quả ${s7.nguon} này chạy trước bản 3.12, khi app chỉ lưu trị lớn nhất tại vị trí kiểm tra. ${mayEdit() ? "Chạy lại mô hình một lần để có biểu đồ bao." : "Chủ hồ sơ cần chạy lại mô hình một lần để có biểu đồ bao."}`), go];
  const f = (t) => el("p", { className: "soft" }, t);
  const beam = (line) => {
    const cross = line.ten === "DN", b = g.dam.find((x) => x.ten === line.ten), axis = cross ? "Y" : "X";
    const at = [...new Set(cross ? project.so_lieu.axes.map((a) => a.y) : g.coc.filter((p) => Math.abs(p.y - b.y0) < 1.6).map((p) => p.x))];
    const row = (t, q, k, sign) => { const [a, x] = peak(line, "uls", q + k, sign), [c, y] = peak(line, "sls", q + k, sign); return [t, Math.round(a), x, Math.round(c), y]; };
    return [el("h3", {}, beamName(line.ten) + (cross ? ", bao của mọi khung" : "")), legend(),
      el("h4", {}, "Mô men (kNm)"), beamChart(line, "M", "kNm", axis, at, true), el("h4", {}, "Lực cắt (kN)"), beamChart(line, "V", "kN", axis, at, false),
      table(["Trị lớn nhất", "ULS", `Tại ${axis} (m)`, "SLS", `Tại ${axis} (m) `], [row("Mô men căng thớ dưới (kNm)", "M", "_max", 1), row("Mô men căng thớ trên (kNm)", "M", "_min", -1), row("Lực cắt dương (kN)", "V", "_max", 1), row("Lực cắt âm (kN)", "V", "_min", -1)]),
      f(`Mô men dương căng thớ dưới và vẽ xuống dưới. Tam giác là ${cross ? "các trục dọc" : "hàng cọc đỡ dầm"}. ${cross ? "Mỗi điểm là trị lớn nhất trong mọi dầm ngang ở cùng Y, nên không phải biểu đồ của riêng một khung. " : ""}Các trị trên đường bao không xảy ra cùng lúc.`)];
  };
  const pile = () => {
    const most = piles.reduce((a, b) => Math.max(...b.uls.N_max) > Math.max(...a.uls.N_max) ? b : a), box = el("div", {}), pick2 = el("select", { className: "edit", "aria-label": "Hàng cọc" }, ...piles.map((x) => el("option", { value: x.ten, selected: x === most }, x.ten)));
    const show = () => { const x = piles.find((y) => y.ten === pick2.value), cut = (g.mat_cat?.coc || []).find((y) => y.hang === x.ten); box.replaceChildren(pileChart(x, cut ? cut.dat : NaN)); };
    pick2.onchange = show; show();
    const top = (x, st, k) => Math.round(Math.max(...x[st][k])), up = (x, st) => Math.round(Math.max(0, -Math.min(...x[st].N_min)));
    return [el("h3", {}, "Cọc"), el("p", {}, "Hàng cọc: ", pick2), legend(), box,
      table(["Hàng", "Nén ULS (kN)", "Nhổ ULS (kN)", "M ULS (kNm)", "V ULS (kN)", "Nén SLS (kN)", "Nhổ SLS (kN)", "M SLS (kNm)"], piles.map((x) => [x.ten, top(x, "uls", "N_max"), up(x, "uls"), top(x, "uls", "M"), x.uls.V ? top(x, "uls", "V") : null, top(x, "sls", "N_max"), up(x, "sls"), top(x, "sls", "M")])),
      f("Mỗi đường là bao của mọi cọc trong hàng, chưa cộng trọng lượng cọc. M và V là căn tổng bình phương của trị lớn nhất hai phương nên không có dấu. Thẻ Kiểm tra cọc ghép hai trị lớn nhất trên cả chiều dài cọc, nên mô men ở đó có thể lớn hơn một chút."),
      ...(piles[0].uls.V ? [] : [f("Không có lực cắt của cọc vì kết quả thiếu cột V3. Tải lại chương trình nối ở thẻ Mô hình và nội lực, hoặc xuất bảng Element Forces đủ cột.")])];
  };
  return [el("p", {}, FROM[s7.nguon]), pages("env", [...beams.map((x) => beamName(x.ten)), "Cọc"], (i) => i < beams.length ? beam(beams[i]) : pile())];
}

// Hai nguồn lực đặt cạnh nhau; đổi nguồn là tạo phiên bản mới rồi tính lại
function source(code, label, file, app, log) {
  const s = choose(code, project.so_lieu.v[code]), name = FIELDS[code].chon.find((x) => x !== "Hồ sơ"), again = el("button", { className: "quiet", onclick: () => busy(again, "Đang gọi lại app…", compute) }, "Gọi lại");
  s.onchange = () => busy(s, "Đang tính lại…", async () => { await setValues({ [code]: s.value }); await compute(); });
  return el("div", {}, el("p", {}, "Nguồn đang dùng: ", mayEdit() ? s : project.so_lieu.v[code]),
    ...(app ? [] : [el("div", { className: "alert" }, el("p", {}, `Chưa có kết quả từ app ${name}. ${log ? log.ghi_chu : ""}`), again)]),
    table(["Nguồn", label, "Chi tiết"], [["Hồ sơ", ...file], ...(app ? [[name, ...app]] : [])]));
}

const DOUBT = ["Giả định", "Suy ra", "Chờ bổ sung"];
// Bảng của hồ sơ, chỉ để xem: [tên, cột, các dòng]
const LOAD_NAMES = { SW: "Bản thân", LL: "Hàng hóa", BL: "Va tàu", ML: "Neo tàu", CR: "Cần trục", WA: "Sóng", WI: "Gió", CU: "Dòng chảy", TM: "Nhiệt độ" };
const FORCE = [["Trường hợp", "case"], ["Điểm neo", "point"], ["Dọc bến Tx (kN)", "tx"], ["Ngang bến Ny (kN)", "ny"], ["Đứng Vz (kN)", "vz"]];
const TABLES = {
  ships: ["Đội tàu", [["DWT", "dwt"], ["LOA (m)", "loa"], ["LBP (m)", "lbp"], ["B (m)", "b"], ["Mớn đầy (m)", "draft"], ["Mớn dằn (m)", "draft_ballast"], ["Lượng giãn nước (t)", "disp"], ["Ce", "ce"], ["FS", "fs"]]],
  mooring_sls: ["Lực neo khi khai thác (SLS)", FORCE], mooring_uls: ["Lực neo cực hạn tại một bích (ULS)", FORCE],
  mooring_ship: ["Tổng lực gió và dòng chảy lên tàu", [["Trường hợp", "case"], ["Dọc bến (kN)", "fx"], ["Ngang bến (kN)", "fy"]]],
  axes: ["Trục dọc", [["Trục", "name"], ["Y từ mép biển (m)", "y"], ["Dầm dọc", "beam"]]],
  sections: ["Tiết diện dầm", [["Mã", "code"], ["Tên", "name"], ["b (m)", "b"], ["h (m)", "h"]]],
  piles: ["Hàng cọc", [["Hàng", "row"], ["Trục", "axis"], ["Lệch X (m)", "dx"], ["Lệch Y (m)", "dy"], ["Đặt ở", "frames"], ["Độ xiên gốc 1:n", "rake"], ["Hướng xiên", "rake_dir"], ["D (m)", "d"], ["t (m)", "t"], ["Mặt đất (mCD)", "ground"], ["nh (kN/m³)", "nh"]]],
  boreholes: ["Hố khoan", [["Hố", "name"], ["Miệng hố (mCD)", "top"], ["Chiều dài cọc (m)", "pile_length"]]],
  soils: ["Chỉ tiêu cơ lý theo lớp", [["Lớp", "layer"], ["Loại", (r) => ({ clay: "Sét", sand: "Cát", rock: "Đá" })[r.kind]], ["γ (kN/m³)", "gamma"], ["cu (kPa)", "cu"], ["β", "beta"], ["fs lớn nhất (kPa)", "fs_max"], ["Nq", "nq"], ["qb lớn nhất (kPa)", "qb_max"], ["qu (kPa)", "qu"], ["fs đá (kPa)", "fs_rock"]]],
  pile_factors: ["Hệ số sức kháng của cọc", [["Cách tính", "name"], ["Thân, nén", "shaft_c"], ["Thân, nhổ", "shaft_t"], ["Mũi", "base"], ["Mô hình", "model"]]],
  layers: ["Địa tầng", [["Hố", "bh"], ["Lớp", "layer"], ["Đáy lớp (mCD)", "bottom"]]],
  strips: ["Dải tải ngang bến", [["Dải", "name"], ["Y đầu (m)", "y0"], ["Y cuối (m)", "y1"], ["q (kN/m²)", "q"]]],
  patterns: ["Sơ đồ xếp tải", [["Sơ đồ", "name"], ["Dọc bến", "along"], ["Ngang bến", "across"]]],
  scope_ranges: ["Biến được đổi khi tính tối ưu", [["Biến", "name"], ["Nhỏ nhất (m)", "lo"], ["Lớn nhất (m)", "hi"], ["Bước (m)", "step"]]],
  scope_piles: ["Loại cọc được chọn", [["Loại cọc", "name"], ["D (mm)", "d"], ["t (mm)", "t"], ["Được dùng", "use"]]],
  slab_zones: ["Thép bản theo vùng (đường kính / bước, mm)", [["Vùng", "name"], ["Y đầu (m)", "y0"], ["Y cuối (m)", (r) => r.y1 ?? "tới mép bờ"], ...[["Dọc bến, trên", "xt"], ["Dọc bến, dưới", "xb"], ["Ngang bến, trên", "yt"], ["Ngang bến, dưới", "yb"]].map(([t, k]) => [t, (r) => `D${fmt(r[k + "_d"])} / ${fmt(r[k + "_s"])}`])]],
  trucks: ["Xe chở container (tải trục tĩnh)", [["Xe", "truck"], ["Trục", "axle"], ["Cách trục trước (m)", "at"], ["Tải trục (kN)", "load"], ["Số bánh", "wheels"], ["Tim hai bánh trong (m)", "inner"], ["Tim hai bánh cùng bên (m)", "pair"], ["Bề rộng vệt (m)", "width"], ["Áp lực vệt (kN/m²)", "pressure"]]],
  scope_bars: ["Thép lõi đầu cọc được chọn", [["Thép lõi", "bars"], ["Được dùng", "use"]]],
};
function caseTable(key) {
  const c = project.so_lieu, loads = Object.keys(LOAD_NAMES);
  if (key === "caps") return [el("h3", {}, "Đài cọc (kN mỗi đài)"), table(["Loại", "Trọng lượng"], Object.entries(c.caps))];
  if (key === "gamma") return [el("h3", {}, "Hệ số cho từng loại tải"), table(["Tải", "γ ULS-B", "γ ULS-C", "ψ0", "ψ1", "ψ2"], loads.map((k) => [`${k}, ${LOAD_NAMES[k].toLowerCase()}`, ...["ULS-B", "ULS-C", "psi0", "psi1", "psi2"].map((f) => c.gamma[f][k] ?? null)])),
    el("p", {}, `Khi kiểm nhổ cọc, bản thân nhân ${fmt(c.gamma.NHO.SW)}.`)];
  if (key === "roles") return [el("h3", {}, "Vai trò của tải trong từng tổ hợp"), el("p", {}, "G là tải thường xuyên, C là tải chủ đạo, K là tải đi kèm (nhân ψ0). Hệ số cuối cùng xem ở thẻ Tổ hợp."), table(["Tổ hợp", ...loads], Object.entries(c.roles).map(([n, r]) => [n, ...loads.map((k) => r[k] ?? "")]))];
  if (key === "ground") return [el("h3", {}, "Mặt đất tại từng hàng cọc"), el("p", {}, c.v.mai_nguon === "Mái dốc" ? `Đang lấy theo mái dốc 1:${fmt(c.v.mai_m)}. Cọc xiên tính tại chỗ cọc gặp mặt mái, không phải ở đầu cọc.` : "Đang lấy theo bảng hàng cọc. Bốn số ở trên chỉ là gợi ý suy từ hàng cọc đầu và cuối, chưa ảnh hưởng kết quả. Muốn dùng thì chọn Mái dốc ở dòng đầu rồi bấm Lưu và tính lại."),
    table(["Hàng", "Trục", "Bảng hàng cọc (mCD)", "Đang dùng để tính (mCD)"], c.piles.map((p) => [p.row, p.axis, p.ground_table ?? p.ground, p.ground])), el("p", { className: "soft" }, "Hình mặt cắt ngang ở thẻ Mặt bằng.")];
  const [title, cols] = TABLES[key];
  return [el("h3", {}, title), c[key].length ? table(cols.map((x) => x[0]), c[key].map((r) => cols.map(([, k]) => typeof k === "function" ? k(r) : r[k]))) : el("p", {}, "Chưa nhập.")];
}

const label = (x, y, text, size, anchor = "start") => { const t = svg("text", { x, y, "text-anchor": anchor }); t.style.fontSize = `${size}px`; t.textContent = text; return t; };

// Mặt cắt ngang, một đơn vị là 1 m theo cả hai phương. Trục đứng của SVG hướng xuống nên cao độ đổi dấu.
function cross(m) {
  const v = project.so_lieu.v, B = v.b_ben, top = v.z_mat, F = 1.15, [x0, x1] = [m.dat[0][0], m.dat[m.dat.length - 1][0]];
  const low = Math.min(...m.coc.map((p) => p.z1), ...m.dat.map((p) => p[1])) - 1, W = x1 - x0, rows = [];
  for (const p of [...m.coc].sort((a, b) => a.y1 - b.y1)) { const same = rows.find((r) => Math.abs(r.y - p.y1) < .3); same ? same.names.push(p.hang) : rows.push({ y: p.y1, names: [p.hang] }); }
  const ends = [];                                         // hai nhãn sát nhau thì xuống dòng dưới
  for (const r of rows) { r.text = r.names.join(", "); const half = r.text.length * F * .3 + .3; let k = ends.findIndex((e) => e <= r.y - half); if (k < 0) k = ends.length; ends[k] = r.y + half; r.line = k; }
  const s = svg("svg", { viewBox: `${x0 - 9} ${-top - 7} ${W + 18} ${top - low + 9 + ends.length * 1.5}`, role: "img", "aria-label": "Mặt cắt ngang điển hình của bến", class: "cross" });
  const line = (a, b, c, d, cls, extra) => s.append(svg("line", { x1: a, y1: -b, x2: c, y2: -d, class: cls, ...extra }));
  const box = (x, z, w, h, cls) => s.append(svg("rect", { x, y: -z, width: w, height: h, class: cls }));
  const sea = [[x0, v.hwl_tk], ...m.dat.map(([y, z]) => [y, Math.min(z, v.hwl_tk)]), [x1, v.hwl_tk]];
  s.append(svg("polygon", { points: sea.map(([y, z]) => `${y},${-z}`).join(" "), class: "water" }));
  s.append(svg("polygon", { points: [...m.dat, [x1, low], [x0, low]].map(([y, z]) => `${y},${-z}`).join(" "), class: "soil" }));
  for (const p of m.coc) line(p.y0, p.z0, p.y1, p.z1, p.y0 === p.y1 ? "shaft" : "shaft lean", { "stroke-width": p.d });
  box(0, top, B, m.dam_ngang, "cap");
  for (const d of m.dam) if (d.b) box(d.y - d.b / 2, top, d.b, d.h, d.loai === "DCT" ? "girder crane" : "girder");
  box(0, top, B, v.t_ban, "deck");
  box(-1.2, top - v.dem_sau + v.dem_h / 2, 1.2, v.dem_h, "fender");
  for (const [z, name] of [[v.hwl_tk, "Mực nước cao"], [v.lwl_tk, "Mực nước thấp"]]) { line(x0, z, x1, z, "level"); s.append(label(x0 - .4, -z + .4, fmt(z), F, "end"), label(x0 + .3, -z - .3, name, F * .76)); }
  s.append(label(x1 + .4, -top + .4, fmt(top), F), label(x1 + .4, -m.dat[m.dat.length - 1][1] + .4, fmt(m.dat[m.dat.length - 1][1]), F), label(x0 - .4, -m.dat[0][1] + .4, fmt(m.dat[0][1]), F, "end"));
  line(B, top, x1, top, "level");
  // Kích thước giữa các trục
  const zd = top + 2, marks = [0, ...m.dam.map((d) => d.y), B];
  line(0, zd, B, zd, "dim");
  marks.forEach((y, i) => { line(y, zd - .4, y, zd + .4, "dim"); if (i && y - marks[i - 1] > 1.2) s.append(label((y + marks[i - 1]) / 2, -zd - .4, fmt(y - marks[i - 1]), F * .9, "middle")); });
  for (const d of m.dam) s.append(svg("circle", { cx: d.y, cy: -zd - 3, r: 1.1, class: "bubble" }), label(d.y, -zd - 2.6, d.ten, F, "middle"));
  if (m.doc) { const a = m.dat.findIndex((p, i) => i && p[1] !== m.dat[i - 1][1]); if (a > 0) { const t = label((m.dat[a][0] + m.dat[a - 1][0]) / 2, -(m.dat[a][1] + m.dat[a - 1][1]) / 2 + 2.2, `Mái 1:${fmt(m.doc)}`, F * 1.2, "middle"); t.setAttribute("class", "halo"); s.append(t); } }
  for (const r of rows) s.append(label(r.y, -low + 1.4 + r.line * 1.5, r.text, F, "middle"));
  return [el("p", {}, `Hình vẽ đúng tỷ lệ, cao độ theo mCD, kích thước theo mét. Mặt đất lấy theo ${m.doc ? `mái dốc 1:${fmt(m.doc)}` : "bảng hàng cọc, nối thẳng giữa các hàng"} (đổi ở thẻ Số liệu, trang Mái dốc gầm bến). Cọc cam là cọc xiên trong mặt phẳng cắt. ${m.ho_khoan ? `Mũi cọc vẽ theo hố khoan ${m.ho_khoan}.` : ""}`), el("div", { className: "scroll" }, s),
    table(["Hàng cọc", "Trục", "Đặt trên", "Y đầu cọc (m)", "Mặt đất đang dùng (mCD)", "Mặt đất ở bảng hàng cọc (mCD)", "Mũi cọc (mCD)"], m.coc.map((p) => [p.hang, p.truc, p.tren, p.y0, p.dat, p.dat_bang, p.z1]))];
}

const VIEW = {
  sum(s, run) {
    const n = Object.entries(s.dem).map(([k, v]) => `${v} ${k[0].toLowerCase()}${k.slice(1)}`).join(", ");
    return [el("p", {}, `Có ${s.bang.length} điều kiện: ${n}. K là giới hạn chia giá trị; mức dự trữ yêu cầu từ ${fmt(project.so_lieu.v.k_min)} đến ${fmt(project.so_lieu.v.k_max)}.`),
      table(["Nhóm", "Điều kiện", "Giá trị", "Giới hạn", "Đơn vị", "K", "Trạng thái", "Ghi chú"], pick(s.bang, "nhom", "ten", "gia_tri", "gioi_han", "don_vi", "K", "trang_thai", "ghi_chu")),
      ...(run.results.S0.ket_qua.length ? [el("h3", {}, "Cảnh báo số liệu"), table(["Mức", "Nội dung"], pick(run.results.S0.ket_qua, "muc", "noi_dung"))] : [])];
  },
  input() {
    const { v, status } = project.so_lieu, edit = mayEdit();
    const search = el("input", { type: "search", placeholder: "Tìm theo tên hoặc mã, ví dụ đệm, fck", "aria-label": "Tìm số liệu" });
    const doubt = el("input", { type: "checkbox" }), count = el("span"), box = el("div");
    const apply = el("button", { onclick: () => busy(apply, "Đang lưu và tính lại…", async () => { openProject(await setValues(Object.fromEntries(changed))); await compute(); say(`Đã lưu thành phiên bản ${project.phien_ban} và tính lại.`); }) }, "Lưu và tính lại");
    const note = () => { apply.disabled = !changed.size; count.textContent = changed.size ? `${changed.size} số chưa lưu` : ""; };
    const set = (k, x) => { x === v[k] ? changed.delete(k) : changed.set(k, x); note(); };
    const row = (k) => {
      const f = FIELDS[k], name = el("span", {}, f.ten, el("small", {}, k)), tail = [f.don_vi, state(status[k] || ""), f.ghi_chu];
      const now = changed.has(k) ? changed.get(k) : v[k];
      if (!edit) return [name, exact(v[k]), ...tail];
      if (k === "dem_z") return [name, "App tự tính", ...tail];
      if (f.chon) { const s = choose(k, now); s.onchange = () => set(k, s.value); return [name, s, ...tail]; }
      const input = el("input", { className: "edit", value: exact(now), "aria-label": f.ten });
      input.onchange = () => {
        const t = input.value.trim();
        let x = t === "" ? null : t;
        if (x !== null && (typeof v[k] === "number" || k === "ct_x1")) {
          // Chỉ nhận kiểu Việt Nam: 1.234,5. Dấu chấm phải đúng nhóm ba số, để 1.088 không bị hiểu nhầm thành 1,088
          if (!/^[-−]?(\d+|\d{1,3}(\.\d{3})+)(,\d+)?$/.test(t)) { say(`${f.ten}: nhập số thập phân bằng dấu phẩy, ví dụ 1,05.`, true); input.value = exact(v[k]); changed.delete(k); return note(); }
          x = Number(t.replace(/\./g, "").replace(",", ".").replace("−", "-"));
        }
        say(""); set(k, x);
      };
      return [name, input, ...tail];
    };
    const grid = (codes) => table(["Thông số", "Giá trị", "Đơn vị", "Trạng thái", "Nguồn, ghi chú trong file mẫu"], codes.map(row));
    const body = (i) => {
      const p = PAGES[i], parts = p.muc.flatMap((m) => [el("h3", {}, m.ten), grid(m.ma)]);
      return [el("h2", {}, p.ten), ...parts, ...p.bang.flatMap(caseTable), ...(edit && p.bang.length ? [el("p", { className: "soft" }, "Các bảng nhiều dòng chỉ xem ở đây. Muốn sửa thì sửa trong file Excel rồi bấm Nạp lại Excel.")] : [])];
    };
    const names = PAGES.map((p) => { const n = p.muc.flatMap((m) => m.ma).filter((k) => DOUBT.includes(status[k])).length; return n ? [p.ten, el("span", { className: "badge", title: "Số ô cần xác nhận" }, String(n))] : p.ten; });
    const fill = () => {
      const q = search.value.trim().toLowerCase();
      if (!q && !doubt.checked) return box.replaceChildren(pages("input", names, body));
      const found = PAGES.map((p) => [p.ten, p.muc.flatMap((m) => m.ma).filter((k) => (k.includes(q) || FIELDS[k].ten.toLowerCase().includes(q)) && (!doubt.checked || DOUBT.includes(status[k])))]).filter((x) => x[1].length);
      box.replaceChildren(...(found.length ? found.flatMap(([t, codes]) => [el("h3", {}, t), grid(codes)]) : [el("p", {}, "Không có số liệu nào khớp.")]));
    };
    search.oninput = fill; doubt.onchange = fill; note(); fill();
    return [el("div", { className: "row tools" }, el("div", { className: "grow" }, search), el("label", { className: "check" }, doubt, "Chỉ hiện số cần xác nhận"), ...(edit ? [count, apply] : [el("span", { className: "soft" }, "Chỉ xem")])), box];
  },
  plan(g) {
    const c = project.so_lieu, v = c.v, { l_pd: L, b_ben: B } = v, size = Math.max(2, L / 75);
    const names = c.axes.map((a) => { const rows = c.piles.filter((p) => p.axis === a.name).map((p) => p.row); return [a.y, rows.length === 1 && rows[0] === a.name ? a.name : `${a.name}: ${rows.join(", ") || "không có cọc"}`]; });
    const left = Math.max(...names.map((n) => n[1].length)) * size * .56 + 3;
    const s = svg("svg", { viewBox: `${-left} ${-4.2 * size} ${L + left + 3} ${B + 6.7 * size}`, role: "img", "aria-label": `Mặt bằng ${g.so_coc} cọc` }, svg("rect", { x: 0, y: 0, width: L, height: B, class: "slab" }));
    for (const d of g.dam) s.append(svg("line", { x1: d.x0, x2: d.x1, y1: d.y0, y2: d.y1, class: d.loai === "DCT" ? "rail" : "beam" }));
    for (const p of g.coc) s.append(svg("circle", { cx: p.x, cy: p.y, r: .55, class: p.xien_goc ? "raked" : "pile" }, svg("title", {}, `Hàng ${p.hang}, khung ${p.khung}`)));
    for (const [y, t] of names) s.append(label(-1.5, y + size * .35, t, size, "end"));
    g.bich_neo.forEach((b, i) => s.append(svg("rect", { x: b.x - .6, y: -.6, width: 1.2, height: 1.2, class: "bollard" }, svg("title", {}, `Bích ${i + 1}, khung ${b.khung}, X = ${fmt(b.x)} m`)), label(b.x, -size, String(i + 1), size, "middle")));
    s.append(label(0, -2.7 * size, "Phía biển. Ô vuông có số là bích neo", size), label(0, B + 1.6 * size, "Phía bờ", size));
    return [el("h3", {}, "Mặt bằng cọc"), el("p", {}, `${g.so_coc} cọc, ${g.dem_va.length} đệm va, ${g.bich_neo.length} bích neo. Đường đỏ là dầm cần trục. Chấm cam là cọc xiên, mô hình ${v.xu_ly_xien === "Đúng độ xiên" ? "dựng đúng độ xiên" : "đang coi là cọc thẳng (đổi ở thẻ Số liệu, trang Bố trí cọc)"}. Bên trái là tên trục và ký hiệu các hàng cọc trên trục đó.`), el("div", { className: "scroll" }, s),
      el("h3", {}, "Mặt cắt ngang điển hình"), ...(g.mat_cat ? cross(g.mat_cat) : [el("p", {}, "Bấm Tính để vẽ mặt cắt ngang.")]),
      el("h3", {}, "Khối lượng bê tông (m³)"), table(["Phần", "Thể tích"], Object.entries(g.the_tich_be_tong))];
  },
  load(g, run) {
    const b = run.results.berthing, m = run.results.mooring, c = project.so_lieu, v = c.v, big = g.ML.nguon === "Hồ sơ" ? g.ML.luc_lon_nhat_SLS : Math.max(0, ...c.mooring_sls.map((x) => Math.hypot(x.tx, x.ny, x.vz)));
    const w = g.WA.coc, names = { khai_thac: "Khai thác", cuc_han: "Cực hạn" }, sum = (rows) => Math.max(0, ...rows.map((x) => x.tong_kN));
    const top = b?.dem[0], K = (k) => k ? ratio(k) : "không có";
    const list = [
      ["Tóm tắt", () => [table(["Tải", "Trị đại diện", "Đơn vị", "Ghi chú"], [
        ["BL, va tàu", g.BL.R, "kN mỗi đệm", `Nguồn: ${g.BL.nguon}. ${g.BL.dem}, ma sát dọc bến ${fmt(g.BL.ma_sat)} kN`],
        ["ML, neo tàu khai thác", g.ML.luc_lon_nhat_SLS, "kN mỗi bích", `Nguồn: ${g.ML.nguon}`], ["ML, neo tàu cực hạn", g.ML.suc_bich, "kN mỗi bích", "Theo sức chịu của bích"],
        ["SW, bản thân", g.SW.tong_chung_kN, "kN", "Chưa kể cọc và hà bám"], ["LL, hàng hóa", sum(g.LL), "kN", `Sơ đồ nặng nhất trong ${g.LL.length} sơ đồ`],
        ["CR, cần trục khai thác", Math.max(g.CR.khai_thac.bien, g.CR.khai_thac.bo), "kN mỗi bánh", `Ray biển ${fmt(g.CR.khai_thac.bien)}, ray bờ ${fmt(g.CR.khai_thac.bo)}`], ["CR, cần trục khi bão", Math.max(g.CR.bao.bien, g.CR.bao.bo), "kN mỗi bánh", `Ray biển ${fmt(g.CR.bao.bien)}, ray bờ ${fmt(g.CR.bao.bo)}`],
        ["WI, gió cực hạn", g.WI.cuc_han.tong_len_mat_dai, "kN", "Lên mặt dài của bến"], ["WA, sóng cực hạn", w.cuc_han.luc_mot_coc, "kN mỗi cọc", ""], ["CU, dòng chảy", g.CU.coc_x, "kN/m cọc", "Theo phương dọc bến"],
        ["TM, nhiệt độ", g.TM.tang, "°C", `Giảm ${fmt(Math.abs(g.TM.giam))} °C`], ["EP, áp lực đất", g.EP.co ? -g.EP.thuong_xuyen.Fy : null, "kN/m", g.EP.co ? "Đất và nước, đẩy ra biển" : "Bến không có tường chắn đất"]])]],
      ["Va tàu", () => [source("nguon_va", "Phản lực đệm (kN)", [v.dem_r, `${v.dem_loai}, hấp thụ ${fmt(v.dem_ead)} kNm`], b && [top?.R ?? null, `${top ? `${top.hang} ${top.ten}, hấp thụ ${fmt(top.E)} kNm` : "Không tìm được đệm"}. Năng lượng cần ${fmt(b.E_can)} kNm. ${b.ghi_chu}`], run.log.berthing),
        el("h3", {}, "Năng lượng va theo từng tàu"), el("p", {}, `Đệm đang dùng: ${g.BL.dem}, hấp thụ ${fmt(g.BL.hap_thu)} kNm.`), table(["DWT", "EC (kNm)", "EC × FS (kNm)", "K", "Lực va lên bến (kN)", "Ma sát dọc bến (kN)"], pick(g.BL.tau, "dwt", "EC", "EA", "K").map((x) => [...x, g.BL.R, g.BL.ma_sat])), el("p", { className: "soft" }, "Lực va lấy bằng phản lực đặc trưng của đệm, nên giống nhau cho mọi tàu."),
        ...(b ? [el("h3", {}, "Năng lượng va theo berthing, PIANC 2024"), table(["DWT", "EC (kNm)", "Ce", "Cm", "Hệ số dùng", "γE của PIANC", "Năng lượng thiết kế (kNm)", "K với đệm hồ sơ"], pick(b.tau, "dwt", "EC", "Ce", "Cm", "gamma_E", "gamma_E_PIANC", "EA", "K")),
          el("h3", {}, "Các đệm berthing đề xuất"), table(["Hãng", "Loại", "Hấp thụ (kNm)", "Phản lực (kN)"], pick(b.dem, "hang", "ten", "E", "R"))] : []),
        el("h3", {}, "Lực đặt lên mô hình"), el("p", {}, `Đặt ở cao độ ${fmt(g.BL.z)} mCD. Mỗi trường hợp là một đệm chịu va, ma sát dọc bến theo hai chiều.`), table(["Trường hợp", "X (m)", "Fx (kN)", "Fy (kN)", "Mx (kNm)", "My (kNm)"], pick(g.BL.truong_hop, "ten", "x", "Fx", "Fy", "Mx", "My"))]],
      ["Neo tàu", () => [source("nguon_neo", "Lực lớn nhất lên một bích (kN)", [big, "Bảng lực neo khai thác trong file số liệu"], m && [m.bat_loi.Smax, `Gió ${m.bat_loi.theta_w}°, dòng chảy ${m.bat_loi.theta_c}°. ${m.ghi_chu}`], run.log.mooring),
        el("p", {}, `Sức chịu của bích ${fmt(g.ML.suc_bich)} kN, K = ${K(g.ML.K)}.`), ...(g.ML.canh_bao || []).map((t) => el("p", { className: "error" }, t)),
        ...(g.ML.nhom ? [el("h3", {}, "Tổng lực của nhóm bích so với lực lên tàu"), el("p", {}, `Tổng lực ngang bến của các dây phải bằng lực gió và dòng chảy lên tàu. Bảng lực neo thấp hơn thì app tăng mọi dây theo cùng hệ số. Cân bằng dọc bến: ${v.neo_doc.toLowerCase()}.`), table(["Trường hợp", "Số bích", "Hệ số tăng", "Tổng ngang bến (kN)", "Lực ngang lên tàu (kN)", "Tổng dọc bến (kN)", "Lực dọc lên tàu (kN)", "Lực lớn nhất một bích (kN)"], pick(g.ML.nhom, "ten", "so_bich", "he_so", "Fy", "tau_Fy", "Fx", "tau_Fx", "lon_nhat"))] : [el("p", {}, "Kết quả này tính bằng bản cũ. Bấm Tính để xem tổng lực của nhóm bích.")]),
        el("h3", {}, "Khai thác (SLS)"), el("p", {}, "Dấu của Tx là chiều kéo dọc bến: dương về phía X tăng, âm về phía X = 0. App tính thêm trường hợp đảo toàn bộ chiều dọc bến." + (g.ML.nguon === "mooringloads" ? " Bảng là vị trí tàu đầu tiên; nhóm bích được trượt dọc phân đoạn." : "")), table(["Trường hợp", "Bích số", "Khung", "X (m)", "Dọc bến Tx (kN)", "Ngang bến Ny (kN)", "Đứng Vz (kN)", "Hợp lực (kN)"], g.ML.SLS.map((x) => [x.case, x.point, x.khung ?? null, x.x ?? null, x.tx, x.ny, x.vz, Math.hypot(x.tx, x.ny, x.vz)])),
        el("h3", {}, "Cực hạn (ULS), tại một bích"), el("p", {}, `Đặt lần lượt vào ${g.ML.vi_tri.length} bích, hai chiều dọc bến, thành ${g.ML.ULS.length} trường hợp. ULS còn xét cả nhóm bích ở trên, với cùng hệ số tải trọng, rồi lấy bao.`), table(["Trường hợp", "Dọc bến Tx (kN)", "Ngang bến Ny (kN)", "Đứng Vz (kN)", "Hợp lực (kN)"], c.mooring_uls.map((x) => [x.point, x.tx, x.ny, x.vz, Math.hypot(x.tx, x.ny, x.vz)]))]],
      ["Bản thân", () => [table(["Thành phần", "Tổng (kN)"], [...Object.entries(g.SW.tong_kN), ["Tổng, chưa kể cọc và hà bám", g.SW.tong_chung_kN]])]],
      ["Hàng hóa", () => [table(["Sơ đồ", "Số ô tải", "Tổng (kN)"], g.LL.map((p) => [p.ten, p.o_tai.length, p.tong_kN]))]],
      ["Cần trục", () => [el("p", {}, `Quét ${g.CR.vi_tri_quet.length} vị trí. ${g.CR.canh_bao.join(" ")}`), table(["Trạng thái", "Ray biển (kN mỗi bánh)", "Ray bờ (kN mỗi bánh)"], [["Khai thác", g.CR.khai_thac.bien, g.CR.khai_thac.bo], ["Bão", g.CR.bao.bien, g.CR.bao.bo], ["Tựa thường xuyên", g.CR.QP_banh, g.CR.QP_banh]])]],
      ["Gió và dòng chảy", () => [table(["Tải", "Trạng thái", "Lên mặt dài", "Lên mặt ngắn", "Đơn vị"], Object.keys(names).map((k) => ["Gió", names[k], g.WI[k].tong_len_mat_dai, g.WI[k].tong_len_mat_ngan, "kN"])),
        el("h3", {}, "Dòng chảy (kN/m)"), table(["Cấu kiện", "Theo X, dọc bến", "Theo Y, ngang bến"], [["Cọc đứng riêng", g.CU.coc_x, g.CU.coc_y], ["Dầm", g.CU.dam_x, g.CU.dam_y]]),
        ...(g.CU.he_so ? [el("h3", {}, "Hệ số do các cọc che nhau"), el("p", {}, `Cách tính: ${g.CU.cach_nhom.toLowerCase()}. Lực lên từng cọc bằng lực lên cọc đứng riêng nhân hệ số của cọc đó. Đổi ở thẻ Số liệu, trang Điều kiện tự nhiên.`),
          table(["Hướng dòng", "Trung bình", "Nhỏ nhất", "Lớn nhất"], [["Theo X, dọc bến", g.CU.he_so.x.tb, g.CU.he_so.x.min, g.CU.he_so.x.max], ["Theo Y, ngang bến", g.CU.he_so.y.tb, g.CU.he_so.y.min, g.CU.he_so.y.max]])] : [])]],
      ["Sóng", () => [el("h3", {}, "Lên một cọc"), table(["Trạng thái", "H (m)", "T (s)", "L (m)", "Tổng lực (kN)"], Object.keys(names).map((k) => [names[k], w[k].H, w[k].T, w[k].L, w[k].luc_mot_coc])),
        ...(w.cuc_han.dong_thoi ? [el("h3", {}, "Lên cả nhóm cọc"), el("p", {}, g.WA.lech_pha ? "Đỉnh sóng tới từng cọc ở thời điểm khác nhau. Mô hình quét 12 thời điểm trong một chu kỳ. Bảng cho tỉ số giữa tổng lực lớn nhất cùng lúc và tổng khi mọi cọc cùng đạt cực đại." : "Đang đặt lực cực đại lên mọi cọc cùng lúc, là cách thiên về an toàn."),
          table(["Trạng thái", "Sóng theo X, dọc bến", "Sóng theo Y, ngang bến"], Object.keys(names).map((k) => [names[k], ratio(w[k].dong_thoi.x), ratio(w[k].dong_thoi.y)]))] : []), el("p", {}, "Sóng lên dầm và bản xem ở thẻ Số liệu, trang Điều kiện tự nhiên.")]],
      ["Áp lực đất", () => g.EP.co ? [el("p", {}, `Coulomb, Ka = ${fmt(g.EP.Ka)}. Đất và nước ${fmt(-g.EP.thuong_xuyen.Fy)} kN/m, hoạt tải sau tường ${fmt(-g.EP.hoat_tai.Fy)} kN/m, đẩy ra biển.`), table(["Z (mCD)", "Đất (kPa)", "Nước (kPa)", "Hoạt tải (kPa)"], pick(g.EP.phan_bo, "z", "dat", "nuoc", "hoat_tai"))]
        : [el("p", {}, "Bến không có tường chắn đất nên không có áp lực đất. Nếu có, chọn Có ở thẻ Số liệu, trang Áp lực đất.")]],
    ];
    return [pages("load", list.map((x) => x[0]), (i) => [el("h2", {}, list[i][0]), ...list[i][1]()])];
  },
  slab: slabView,
  combo(g) {
    const loads = ["SW", "LL", "BL", "ML", "CR", "WA", "WI", "CU", "TM", ...(project.so_lieu.v.dat_tuong === "Có" ? ["EP", "ES"] : [])];
    return [el("p", {}, "SW bản thân, LL hàng hóa, BL va, ML neo, CR cần trục, WA sóng, WI gió, CU dòng chảy, TM nhiệt độ, EP áp lực đất và nước, ES hoạt tải sau tường. File Excel kết quả có bảng tổ hợp theo tên cột của SAP2000."),
      table(["Tổ hợp", ...loads, "Trùng với"], g.to_hop.map((x) => [x.ten, ...loads.map((k) => x.he_so[k] ?? null), x.trung_voi]))];
  },
  rc(g, run) {
    const x = run.results.rcdesign, log = run.log.rcdesign || {}, again = el("button", { className: "quiet", onclick: () => busy(again, "Đang gọi lại app…", compute) }, "Gọi lại");
    const own = () => [el("h2", {}, "Kiểm tra cốt thép"), el("p", {}, FROM[g.nguon] || FROM["Hồ sơ"]),
    table(["Vị trí", "Dầm", "Thớ", "Thép", "M (kNm)", "V (kN)", "As cần", "As đặt", "K uốn", "wk (mm)", "K nứt", "K cắt"], pick(g.tiet_dien, "vi_tri", "dam", "tho", "thep", "M", "V", "As_req", "As", "K_uon", "wk", "K_nut", "K_cat"))];
    const compare = () => {
      if (!x) return [el("h2", {}, "Đối chiếu rcdesign"), el("div", { className: "alert" }, el("p", {}, `Chưa có kết quả từ app rcdesign. ${log.ghi_chu || ""}`), again)];
      const mark = (k) => k === null || k === undefined ? "không cần" : el("span", { className: k < 1 ? "s-bad" : "" }, ratio(k));
      const low = (k) => typeof k === "number" && k < 1, name = (r) => `${r.vi_tri}, thớ ${r.tho.toLowerCase()}`;
      const bad = x.tiet_dien.map((r) => [name(r), [low(r.K_thep) && "thép dọc", low(r.K_dai) && "đai", low(r.K_nut) && "nứt"].filter(Boolean)]).filter((b) => b[1].length), failed = x.tiet_dien.filter((r) => r.loi).length;
      return [el("h2", {}, "Đối chiếu rcdesign"),
        el("p", {}, `App rcdesign đã tính ${x.tiet_dien.length - failed} tiết diện${failed ? `, từ chối ${failed} tiết diện` : ""}. ${bad.length ? `Theo app này, ${bad.length} tiết diện chưa đạt:` : "Theo app này, mọi tiết diện đều đạt."}`),
        el("ul", {}, ...bad.map(([n, why]) => el("li", {}, `${n}: ${why.join(", ")}`))),
        el("p", {}, `${x.ghi_chu} Đai cần theo rcdesign thường lớn hơn khi lực cắt cao, vì app tính thanh chống 45°, còn bảng Kiểm tra cốt thép cho góc thay đổi theo EC2. ${project.so_lieu.v.nguon_thep === "rcdesign" ? "Thẻ Tổng hợp đang kết luận theo rcdesign." : "Thẻ Tổng hợp đang kết luận theo kết quả app tự tính."} Đổi ở thẻ Số liệu, trang Vật liệu.`),
        table(["Vị trí", "As cần, app", "As cần, rcdesign", "As đặt (mm²)", "K thép", "Đai cần, app", "Đai cần, rcdesign", "Đai đặt (mm²)", "K đai", "Bước đai cần (mm)", "wk, app (mm)", "wk, rcdesign", "K nứt"],
          x.tiet_dien.map((r, i) => { const o = g.tiet_dien[i]; return r.loi ? [name(r), r.loi] : [name(r), Math.max(o.As_req, o.As_min), r.As_req, r.As, mark(r.K_thep), o.Asw_req, r.Asw_req, r.Asw, mark(r.K_dai), r.buoc_dai_dat_K ?? null, o.wk, r.wk, mark(r.K_nut)]; }))];
    };
    return [pages("rc", ["Kiểm tra cốt thép", "Đối chiếu rcdesign"], (i) => [el("div", { className: "wrap" }, ...[own, compare][i]())])];
  },
  cap(g, run) {
    const da = g.he_so.map((f) => f.name), KIND = { clay: "Sét", sand: "Cát", rock: "Đá" }, own = g.nguon === "App tự tính";
    const s7 = run.results.S7 || {}, real = !!s7.nguon && s7.nguon !== "Hồ sơ" && run.results.S9;
    const f = (x) => el("p", { className: "soft" }, x);
    const sum = () => [el("p", {}, "Các số dưới đây tính từ địa chất, tiết diện và vật liệu trong hồ sơ, chưa so với nội lực."),
      el("h3", {}, "Nén"), table(["Cách tính", "Hố khoan yếu nhất", "Theo đất nền (kN)", "Theo vật liệu (kN)", "Sức chịu nén (kN)", "Khống chế bởi"], pick(g.khong_che, "da", "ho_nen", "R_nen", "N_vat_lieu", "nen", "do")),
      el("h3", {}, "Nhổ, theo đất nền"), table(["Cách tính", "Hố khoan yếu nhất", "Sức chịu nhổ (kN)"], pick(g.khong_che, "da", "ho_nho", "R_nho")),
      el("h3", {}, "So với lực cọc"),
      ...(real ? [el("p", {}, `Lực cọc lấy từ ${s7.nguon}, đã cộng trọng lượng cọc.`), table(["Hố khoan", "Nhóm", "N nén", "R nén", "K nén", "N nhổ", "R nhổ", "K nhổ"], pick(run.results.S9.dat_nen, "ho_khoan", "nhom", "N_nen", "R_nen", "K_nen", "N_nho", "R_nho", "K_nho"))]
        : [el("p", {}, "Chưa có lực cọc từ mô hình. Vào thẻ Mô hình và nội lực để tính bằng OpenSees hoặc SAP2000.")])];
    const soil = () => {
      const box = el("div", {}), pickHole = el("select", { "aria-label": "Hố khoan", onchange: () => show() }, ...g.dat_nen.map((x) => el("option", { value: x.ho_khoan }, x.ho_khoan)));
      pickHole.value = g.khong_che[g.khong_che.length - 1].ho_nen;
      const show = () => { const x = g.dat_nen.find((h) => h.ho_khoan === pickHole.value); box.replaceChildren(
        table(["Lớp", "Loại", "Từ (mCD)", "Đến (mCD)", "Dày (m)", "σ′v đáy lớp (kPa)", "f trung bình (kPa)", "Rs (kN)"], x.lop.map((y) => [y.lop, KIND[y.loai], y.tu, y.den, y.day, y.sigma_v, y.f, y.Rs])),
        el("p", {}, `Tổng ma sát thân Rs = ${fmt(x.Rs)} kN. Mũi cọc ở lớp ${x.lop_mui}: qb = ${fmt(x.qb)} kPa, diện tích mũi ${fmt(x.A_mui)} m², Rb = ${fmt(x.Rb)} kN.`),
        table(["Cách tính", "γ thân, nén", "γ thân, nhổ", "γ mũi", "γ mô hình", "R nén (kN)", "R nhổ (kN)"], g.he_so.map((k) => [k.name, k.shaft_c, k.shaft_t, k.base, k.model, x[k.name].nen, x[k.name].nho]))); };
      show();
      return [el("h3", {}, "Từng lớp tại một hố khoan"), el("p", {}, "Hố khoan: ", pickHole), box,
        f("Sét: f = α·cu, α = 0,5ψ^(−0,5) khi ψ ≤ 1 và 0,5ψ^(−0,25) khi ψ > 1, ψ = cu/σ′v; qb = 9cu. Cát: f = β·σ′v, qb = Nq·σ′v, có giới hạn trên. Đá: f nhập trực tiếp, qb = n·qu. R nén = (Rs/γ thân + Rb/γ mũi)/γ mô hình; R nhổ chỉ tính Rs."),
        el("h3", {}, "Mọi hố khoan"), table(["Hố khoan", "Mũi (mCD)", "Lớp mũi", "Rs (kN)", "Rb (kN)", ...da.flatMap((k) => [`Nén, ${k}`, `Nhổ, ${k}`])], g.dat_nen.map((x) => [x.ho_khoan, x.mui, x.lop_mui, x.Rs, x.Rb, ...da.flatMap((k) => [x[k].nen, x[k].nho])]))];
    };
    const body = () => [el("p", {}, `Phần kiểm tra đang dùng: ${g.nguon}. Đổi ở thẻ Số liệu, trang Vật liệu.`), ...(g.loi ? [el("p", { className: "s-bad" }, g.loi)] : []),
      ...g.vat_lieu.flatMap((x) => [el("h3", {}, `Cọc D${fmt(x.D * 1000)}, dày ${fmt(x.t * 1000)} mm, hàng ${x.hang.join(", ")}`),
        table(["Đại lượng", "App tính", "Bảng nhà sản xuất"], [["Nén dài hạn (kN), dùng cho SLS", x.N_dai_han, g.bang.pdh], ["Mô men nứt khi N = 0 (kNm), dùng cho SLS", x.Mcr, g.bang.mcr], ["Nén cực hạn N Rd (kN), dùng cho ULS", x.N_Rd, g.bang.pnh], ["Mô men cực hạn khi N = 0 (kNm), dùng cho ULS", x.M_Rd0, g.bang.mu], ["Kéo cực hạn (kN)", x.N_keo, "–"]]),
        nm(x.diem, [], "Biểu đồ N–M của thân cọc"),
        table(["A (m²)", "W (m³)", "σce (MPa)", "Ap (mm²)", "σpe (MPa)", "fctm (MPa)", "fcd (MPa)", "fpd (MPa)"], pick([x], "A", "W", "sigma_ce", "Ap", "sigma_pe", "fct", "fcd", "fpd"))]),
      f(`N dài hạn = (fck − σce)·A/4. Mcr = W·(σce + fctm + N/A). Cực hạn theo EN 1992-1-1: bê tông parabol–chữ nhật, thép đàn dẻo, độ lệch tâm tối thiểu bằng D/30 và không dưới 20 mm. ${own ? "Bảng nhà sản xuất chỉ để đối chiếu và có thể ứng với chiều dày thành khác." : ""}`),
      el("h3", {}, "Độ mảnh"), table(["Hàng", "Lu (m)", "Độ mảnh Lu/i", "Lực tới hạn Euler (kN)"], pick(g.uon_doc, "hang", "Lu", "do_manh", "N_cr")),
      f("Coi hai đầu ngàm và đỉnh bến trượt ngang được, tiết diện chưa nứt. App chưa đưa uốn dọc vào kiểm tra. Khi lực nén vượt một phần mười lực tới hạn, cần phân tích bậc hai (EN 1992-1-1, 5.8).")];
    return [pages("cap", ["Kết quả", "Theo đất nền", "Theo vật liệu"], (i) => [sum, soil, body][i]())];
  },
  pile(g, run) {
    return [el("h3", {}, "Chiều dài tính toán"), ...(run.results.S3.lien_ket === "Liên kết đàn hồi" ? [el("p", {}, "Mô hình đang dùng liên kết đàn hồi. Bảng này chỉ dùng để tính giới hạn chuyển vị ngang.")] : []), table(["Hàng", "T (m)", "zf (m)", "Lu (m)", "Giới hạn ngang (mm)"], pick(run.results.S3.hang, "hang", "T", "zf", "Lu", "gioi_han_ngang")),
      el("h3", {}, "Theo vật liệu"), table(["Hàng", "Nhóm", "N (kN)", "Cho phép", "K nén", "M (kNm)", "Cho phép", "K uốn"], pick(g.vat_lieu, "hang", "nhom", "N", "N_cho_phep", "K_nen", "M", "M_cho_phep", "K_uon")),
      el("h3", {}, "Theo đất nền"), table(["Hố khoan", "Nhóm", "Mũi (mCD)", "Lớp", "N nén", "R nén", "K nén", "N nhổ", "R nhổ", "K nhổ"], pick(g.dat_nen, "ho_khoan", "nhom", "mui", "lop_mui", "N_nen", "R_nen", "K_nen", "N_nho", "R_nho", "K_nho")),
      el("h3", {}, `Lõi đầu cọc ${g.loi.bieu_do.thep}`), el("p", {}, "Chấm đỏ là N và M trị bao, không xảy ra cùng lúc, nên điểm nằm ngoài đường cong chưa có nghĩa là không đạt. Cần cặp N–M từ SAP2000."), nm(g.loi.bieu_do.diem, g.loi.kiem_tra, "Biểu đồ N–M của lõi đầu cọc")];
  },
  sap(g, run) {
    const s7 = run.results.S7 || {}, real = !!s7.nguon && s7.nguon !== "Hồ sơ";
    const names = ["Tính bằng OpenSees", "Chạy trên máy SAP2000", "Làm bằng tay", "Mô hình", "Liên kết chân cọc", ...(real ? ["Kiểm cân bằng"] : [])];
    const status = el("p", {}, "Nội lực đang dùng: ", state(run.log.S7.trang_thai), " " + run.log.S7.ghi_chu);
    if (!mayEdit()) return [status, ...(real ? [] : [el("p", { className: "soft" }, "Hồ sơ này chỉ xem nên không chạy mô hình được. Đăng nhập và tạo hồ sơ của mình để tính bằng OpenSees hoặc chạy trên máy SAP2000 của anh/chị. Chưa có kết quả mô hình thì cốt thép và cọc tính theo nội lực ở sheet 15 của file Excel.")]), pages("view", ["Mô hình", "Liên kết chân cọc"], (i) => i ? bases(run) : about(g))];
    const top = [status,
      ...(project.so_lieu.sap ? [clearSap()] : [])];
    return [...top, pages("sap", names, (i) => [openSees, () => remote(), byHand, () => about(g), () => bases(run), () => [table(["Trường hợp", "Phương", "Tổng tải (kN)", "Phản lực (kN)"], pick(s7.balance, "truong_hop", "phuong", "tai", "phan_luc")), ...s7.notes.map((x) => el("p", {}, x))]][i]())];
  },
  env: (_, run) => envelopes(run),
  opt: () => optimiser(),
  step: (log) => [table(["Bước", "Tên", "Trạng thái", "Ghi chú"], Object.entries(log).map(([k, x]) => [k, x.ten, state(x.trang_thai), (x.dung_lai ? "Dùng lại kết quả cũ, đầu vào không đổi. " : "") + (x.ghi_chu || "")]))],
};

// ---- Mô hình: OpenSees trên máy chủ, hoặc SAP2000 trên máy của người dùng
const FROM = { "Hồ sơ": "Nội lực lấy từ sheet 15 của file số liệu, vì chưa có kết quả SAP2000 hoặc OpenSees.", SAP2000: "Nội lực lấy từ kết quả SAP2000.", OpenSees: "Nội lực lấy từ kết quả OpenSees, tính sơ bộ, chưa đối chiếu với SAP2000." };
// Hai cách mô tả chân cọc: đang dùng cách nào, chênh nhau bao nhiêu, lò xo đất lấy ra sao
function bases(run) {
  const { lien_ket: now, lo_xo: soil } = run.results.S3, got = (run.results.S7 || {}).so_sanh, pick2 = choose("coc_lk", now);
  const whole = (x) => Math.round(x);
  const diff = (a, b) => { const p = a > 0.05 ? Math.round((b / a - 1) * 100) : NaN; return isNaN(p) ? "" : `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p)}%`; };
  pick2.onchange = () => busy(pick2, "Đang tính lại…", async () => { await setValues({ coc_lk: pick2.value }); await compute(); say(project.so_lieu.sap ? "Đã đổi liên kết chân cọc. Kết quả mô hình cũ không còn đúng, hãy chạy lại mô hình." : "Đã đổi liên kết chân cọc và dựng lại mô hình."); });
  const how = [el("p", {}, "Cách đang dùng: ", mayEdit() ? pick2 : now),
    el("ul", {}, el("li", {}, "Điểm ngàm giả định: chân cọc ngàm cứng ở độ sâu 1,8T dưới mặt đất."), el("li", {}, "Liên kết đàn hồi: cọc dựng tới mũi, trên lò xo ngang và lò xo đứng tính từ các lớp đất. Lò xo tuyến tính, chưa phải đường cong p-y."))];
  const compare = got ? [el("p", {}, "Cả hai mô hình giải bằng OpenSees, cùng tải trọng. Lực cọc là trị lớn nhất của từng hàng."),
    table(["Chuyển vị (mm), tổ hợp SLS", "Điểm ngàm", "Đàn hồi", "Chênh"], got.chuyen_vi.map((x) => [x.ten, x.ngam, x.dan_hoi, diff(x.ngam, x.dan_hoi)])),
    table(["Hàng", "Nhóm", "Nén, ngàm (kN)", "Nén, đàn hồi", "Chênh", "Nhổ, ngàm (kN)", "Nhổ, đàn hồi", "Chênh"],
      got.coc.map((x) => [x.hang, x.nhom, whole(x.N_ngam), whole(x.N_dan_hoi), diff(x.N_ngam, x.N_dan_hoi), whole(x.nho_ngam), whole(x.nho_dan_hoi), diff(x.nho_ngam, x.nho_dan_hoi)])),
    table(["Hàng", "Nhóm", "Mô men, ngàm (kNm)", "Mô men, đàn hồi", "Chênh"], got.coc.map((x) => [x.hang, x.nhom, whole(x.M_ngam), whole(x.M_dan_hoi), diff(x.M_ngam, x.M_dan_hoi)]))]
    : [el("p", {}, mayEdit() ? "Chưa có bảng so sánh cho số liệu này. Vào trang Tính bằng OpenSees, bấm Tính và so sánh hai cách liên kết." : "Hồ sơ này chưa có bảng so sánh.")];
  const springs = soil.loi ? [el("p", { className: "s-bad" }, soil.loi)] : [
    el("p", {}, `Địa tầng lấy theo hố khoan ${soil.ho_khoan}${soil.tu_chon ? ", là hố có đất gần mặt yếu nhất do app tự chọn" : ""}, dùng chung cho mọi cọc. Mũi cọc ở ${fmt(soil.mui)} mCD.`),
    el("h4", {}, `Các lớp tại hàng cọc ${soil.lop_hang}`),
    table(["Lớp", "Loại", "Từ (mCD)", "Đến (mCD)", "Ngang nhỏ nhất (kN/m²)", "Ngang lớn nhất", "Thân nhỏ nhất (kN/m²)", "Thân lớn nhất"], pick(soil.lop, "lop", "loai", "tu", "den", "ngang_min", "ngang_max", "than_min", "than_max")),
    el("h4", {}, "Tổng độ cứng của một cọc"),
    table(["Hàng", "Mặt đất (mCD)", "Ngập đất (m)", "Ngang (kN/m)", "Thân, đứng (kN/m)", "Mũi, đứng (kN/m)"], pick(soil.hang, "hang", "mat_dat", "ngap_dat", "tong_ngang", "tong_than", "mui")),
    ...soil.ghi_chu.map((x) => el("p", { className: "soft" }, x)),
    el("p", { className: "soft" }, "Lò xo ngang theo Davisson (1970), Highway Research Record 333. Lò xo đứng theo đường t-z và Q-z của API RP 2GEO, lấy ở mức huy động 50% sức kháng. Các hệ số là giá trị thường dùng, sửa ở thẻ Số liệu, trang Bố trí cọc.")];
  return [...how, el("h3", {}, "So sánh hai cách"), ...compare, el("h3", {}, "Lò xo đất"), ...springs];
}

function clearSap() {
  const b = el("button", { className: "quiet", onclick: () => busy(b, "Đang bỏ kết quả…", async () => { await json(`/projects/${project.id}/sap/clear`, { method: "POST", body: new FormData() }); await compute(); }) }, `Bỏ kết quả ${project.so_lieu.sap.solver || "SAP2000"}`);
  return el("p", {}, b);
}
const about = (g) => [el("p", {}, `Mô hình có ${fmt(g.so_nut)} nút, ${fmt(g.so_thanh)} thanh, ${fmt(g.so_vo)} phần tử vỏ, ${fmt(g.so_truong_hop)} trường hợp tải và ${fmt(g.so_to_hop)} tổ hợp. ${project.so_lieu.v.xu_ly_xien === "Đúng độ xiên" ? "Cọc xiên dựng đúng độ xiên." : "Cọc xiên đang được coi là cọc thẳng."}`),
  el("h3", {}, "Tổng tải từng trường hợp (kN)"), table(["Trường hợp", "Fx", "Fy", "Fz"], pick(g.tong_tai, "truong_hop", "Fx", "Fy", "Fz"))];

function byHand() {
  const file = el("input", { type: "file", accept: ".xlsx" });
  file.onchange = () => { const f = file.files[0], d = new FormData(); file.value = ""; if (!f) return; d.append("file", f);
    busy(null, "Đang đọc kết quả SAP2000, có thể mất vài chục giây…", async () => { await json(`/projects/${project.id}/sap`, { method: "POST", body: d }); tab = "sum"; await compute(); say("Đã nạp kết quả SAP2000 và tính lại."); }); };
  const down = el("button", { onclick: () => busy(down, "Đang dựng file…", () => save(`/projects/${project.id}/model.s2k`, `mo-hinh-v${project.phien_ban}.s2k`)) }, "Tải mô hình .s2k");
  return [el("p", {}, "Dùng khi máy SAP2000 không nối được với app."), el("div", { className: "row" }, down, el("label", { className: "button" }, "Nạp kết quả Excel", file)), el("h3", {}, "Cách làm"), steps(
    "Trong SAP2000 chọn File, Import, SAP2000 .s2k Text File, mở file vừa tải. Đọc bảng thông báo, không được có lỗi.",
    "Góc dưới bên phải chọn đơn vị KN, m, C. Chạy Analyze.",
    "Chọn Display, Show Tables. Đánh dấu Joint Displacements, Base Reactions và Element Forces - Frames.",
    "Ở Select Load Cases và Load Combos chọn SW, LL1, BL01A, BAO-SLS, BAO-ULS-B, BAO-ULS-C, QP. Kết quả để dạng Envelopes.",
    "Chọn File, Export All Tables, To Excel, lưu .xlsx rồi nạp lại ở đây.")];
}
const steps = (...rows) => el("ol", {}, ...rows.map((x) => el("li", {}, ...[x].flat())));
const code = (x) => el("code", {}, x);
const when = (t) => t ? new Date(t).toLocaleString("vi-VN") : "Chưa nối lần nào";

function openSees() {
  return [el("p", {}, "Dùng khi chưa có bản quyền SAP2000. Máy chủ của app giải đúng mô hình sẽ gửi cho SAP2000, rồi đưa nội lực, chuyển vị vào kiểm tra cốt thép, cọc và báo cáo. Không phải cài gì."),
    ...(solver ? remote(true) : [el("p", { className: "s-bad" }, backup ? "Máy dự phòng chỉ cho xem nên không giải mô hình được. Chờ máy chủ chính chạy lại." : "Bản app này không kèm OpenSees. Dùng app tại sap-agent.ose.vn.")]),
    el("div", { className: "alert" }, el("p", {}, "Kết quả OpenSees dùng để tính sơ bộ và học tập. Phân tích đàn hồi tuyến tính, chưa đối chiếu với SAP2000 thật. Khi có SAP2000, chạy lại ở trang Chạy trên máy SAP2000; kết quả mới sẽ thay kết quả này.")),
    el("p", { className: "soft" }, "OpenSees là phần mềm của Đại học California, Berkeley, © The Regents of the University of California, chạy qua OpenSeesPy. App dùng cho giảng dạy, phi thương mại. ", el("a", { href: "https://opensees.berkeley.edu/OpenSees/copyright.php", target: "_blank", rel: "noopener" }, "Điều khoản sử dụng"))];
}

// ---- Tính tối ưu: máy chủ chạy nhiều vòng, trang này chỉ theo dõi và cho chọn phương án
function optimiser() {
  const box = el("div", { className: "wide" }, el("p", {}, "Đang tải…")), pid = project.id, url = `/projects/${pid}/optimise`, TONES = { "Đạt": "ok", "Không đạt": "bad" };
  const intro = el("p", {}, "App đổi tiết diện dầm, cỡ cọc, chiều dài cọc và thép lõi đầu cọc theo quy tắc kỹ thuật, giải lại mô hình bằng OpenSees sau mỗi lần đổi, tối đa 8 vòng. Mục tiêu là mọi K đạt mức dự trữ với ít bê tông nhất. Phạm vi được đổi nằm ở thẻ Số liệu, trang Phạm vi tính tối ưu. Hồ sơ này không bị thay đổi.");
  const refresh = async () => {
    clearTimeout(timer);
    let o;
    try { o = await json(url); }
    catch (e) { box.replaceChildren(el("p", { className: "s-bad" }, `Chưa xem được trạng thái: ${e.message}`)); if (box.isConnected) timer = setTimeout(refresh, 5000); return; }
    if (!box.isConnected || project.id !== pid) return;
    const live = o && o.trang_thai === "Đang chạy", send = (path, text) => (e) => busy(e.target, text, async () => { await post(path); await refresh(); });
    const buttons = live ? (o.huy ? [el("button", { className: "quiet", onclick: send(url + "/cancel", "Đang hủy…") }, "Hủy lần tính này")] : [])
      : !mayCreate() ? [el("span", { className: "soft" }, backup ? "Máy dự phòng chỉ cho xem. Chờ máy chủ chính chạy lại." : !me ? "Khách chỉ xem được kết quả đã có. Đăng nhập để tính tối ưu." : "Tài khoản này chưa được cấp quyền tạo hồ sơ nên chỉ xem được kết quả.")]
      : !solver ? [el("span", { className: "s-bad" }, "Bản app này không kèm OpenSees nên không tính tối ưu được. Dùng app tại sap-agent.ose.vn.")]
      : o && o.trang_thai === "Xong" && !o.cu ? [] : [el("button", { onclick: send(url, "Đang gửi…") }, o ? "Tính tối ưu lại" : "Bắt đầu tính tối ưu"), el("span", { className: "soft" }, "Bến nhỏ mất vài phút, bến lớn có thể 20 phút. Có thể đóng trang, kết quả vẫn được lưu.")];
    box.replaceChildren(el("div", { className: "row" }, ...buttons), ...(o ? rounds(o, live) : []));
    if (live) timer = setTimeout(refresh, 5000);
  };
  const rounds = (o, live) => {
    const all = o.vong, name = (r) => r.vong ? `Vòng ${r.vong}` : "Gốc", bad = (r) => r.diem[0], low = (r) => r.diem[1] - r.diem[0];
    const out = [el("p", { className: "gap" }, state(o.trang_thai), " " + o.noi_dung)];
    if (o.cu) out.push(el("p", { className: "s-warn" }, "Hồ sơ hoặc app đã đổi sau lần tính này. Kết quả dưới đây là của phiên bản cũ."));
    if (!all.length) return out;
    const best = all.find((r) => r.vong === o.de_xuat), last = best || all[all.length - 1];
    if (best) out.push(el("div", { className: "alert note" }, el("p", {}, best.vong ? `App đề xuất vòng ${best.vong}: ${bad(best)} điều kiện không đạt, ${low(best)} điều kiện thiếu dự trữ. Thiết kế gốc có ${bad(all[0])} và ${low(all[0])}.` : "Không vòng nào tốt hơn thiết kế gốc theo quy tắc xếp hạng của app."),
      el("p", {}, "Thứ tự xếp hạng: ít điều kiện không đạt nhất, rồi ít điều kiện thiếu dự trữ nhất, rồi ít bê tông nhất. Anh/chị chọn được bất kỳ vòng nào.")));
    out.push(el("h3", {}, "So sánh các vòng"), table(["Phương án", "K nhỏ nhất", "Không đạt", "Thiếu dự trữ", "Bê tông bản, dầm (m³)", "Bê tông cọc (m³)", "Tổng chiều dài cọc (m)", ""], all.map((r) => [name(r), Math.min(...r.kiem_tra.filter((x) => x.K !== null).map((x) => x.K)), bad(r), low(r), Math.round(r.khoi_luong.be_tong_ban_dam), Math.round(r.khoi_luong.be_tong_coc), Math.round(r.khoi_luong.tong_dai_coc),
      r.vong && !live && mayCreate() ? el("button", { className: "quiet mini", onclick: (e) => busy(e.target, "Đang tạo hồ sơ mới…", async () => { const x = await post(`${url}/${r.vong}/apply`); tab = "sum"; await load(x.id); say(`Đã tạo hồ sơ mới từ vòng ${r.vong}. Hồ sơ gốc giữ nguyên.`); }) }, "Duyệt, tạo hồ sơ mới") : ""])));
    if (all[0].khoi_luong) out.push(el("p", { className: "soft" }, "Tổng chiều dài cọc lấy số cọc nhân chiều dài trung bình của các hố khoan. Bê tông chưa gồm đài cọc và lõi đầu cọc."));
    if (all.length > 1) out.push(el("h3", {}, "Mỗi vòng đổi gì, vì sao"), table(["Vòng", "Biến", "Từ", "Thành", "Lý do"], all.flatMap((r) => r.thay_doi.map((x, i) => [i ? "" : String(r.vong), x.bien, x.tu, x.den, x.ly_do]))));
    out.push(el("h3", {}, "Thiết kế của từng vòng"), table(["Biến", ...all.map(name)], Object.keys(all[0].thiet_ke).map((k) => [k, ...all.map((r, i) => i && r.thiet_ke[k] !== all[i - 1].thiet_ke[k] ? el("strong", {}, r.thiet_ke[k]) : r.thiet_ke[k])])));
    const keys = [...new Set(all.flatMap((r) => r.kiem_tra.filter((x) => x.K !== null).map((x) => `${x.nhom}: ${x.ten}`)))];
    out.push(el("h3", {}, "Hệ số dự trữ K của từng vòng"), el("p", {}, `K = giới hạn ÷ giá trị. Đỏ là không đạt (dưới 1), vàng là thiếu dự trữ (dưới ${fmt(project.so_lieu.v.k_min)}) hoặc chưa kết luận.`),
      table(["Điều kiện", ...all.map(name)], keys.map((k) => [k, ...all.map((r) => { const x = r.kiem_tra.find((y) => `${y.nhom}: ${y.ten}` === k && y.K !== null); return x ? el("span", { className: "s s-" + (TONES[x.trang_thai] || "warn") }, ratio(x.K)) : ""; })])));
    if (last.con_thieu.length) out.push(el("h3", {}, `${name(last)}: điều kiện còn thiếu và hướng xử lý`), el("ul", {}, ...last.con_thieu.map((x) => el("li", {}, x))));
    out.push(el("h3", {}, "Phạm vi và giả định"), el("ul", {}, ...o.ghi_chu.map((x) => el("li", {}, x)), el("li", {}, "Kết quả giải bằng OpenSees, đàn hồi tuyến tính, chưa đối chiếu với SAP2000. Người có thẩm quyền phải kiểm tra trước khi dùng cho công trình thật.")));
    return out;
  };
  queueMicrotask(refresh);
  return [intro, box];
}

// Gửi mô hình đi giải và theo dõi. Hỏi lại mỗi 5 giây khi trang này còn mở. here: giải bằng OpenSees trên máy chủ
function remote(here = false) {
  const box = el("div", {}, el("p", {}, "Đang tải…")), pid = project.id, url = `/projects/${pid}/job`;
  const refresh = async () => {
    clearTimeout(timer);
    let j, ms;
    try { [j, ms] = await Promise.all([json(url), here ? [] : json("/machines")]); ms = ms.filter((m) => m.cua_toi); }
    catch (e) { box.replaceChildren(el("p", { className: "s-bad" }, `Chưa xem được trạng thái: ${e.message}`)); if (box.isConnected) timer = setTimeout(refresh, 5000); return; }
    if (!box.isConnected || project.id !== pid) return;
    const live = j && ["Đang chờ", "Đang chạy"].includes(j.trang_thai), online = ms.filter((m) => m.truc_tuyen);
    if (box.dataset.live && j && j.trang_thai === "Xong") {
      delete box.dataset.live;
      return busy(null, `Đã có kết quả ${j.bo_giai}, đang mở…`, async () => { await load(pid); if (!project.lan_chay) await compute(); if ((project.lan_chay.results.S7 || {}).so_sanh) { tab = "sap"; page.sap = 4; } else tab = "sum"; draw(); say(`Đã cập nhật hồ sơ bằng kết quả ${j.bo_giai}.`); });
    }
    if (live) box.dataset.live = "1"; else delete box.dataset.live;
    const send = (path, text) => (e) => busy(e.target, text, async () => { await post(path); await refresh(); });
    const stop = el("button", { className: "quiet", onclick: send(url + "/cancel", "Đang hủy…") }, "Hủy lần chạy này");
    box.replaceChildren(...(here ? [el("div", { className: "row" }, live ? stop : el("button", { onclick: send(`/projects/${pid}/opensees`, "Đang gửi…") }, "Tính bằng OpenSees"), ...(live ? [] : [el("button", { className: "quiet", onclick: send(`/projects/${pid}/opensees?so_sanh=true`, "Đang gửi…") }, "Tính và so sánh hai cách liên kết")]), el("span", { className: "soft" }, "Thường mất dưới 1 phút với bến nhỏ, vài phút với bến lớn. Liên kết đàn hồi lâu hơn vài lần. Có thể đóng trang, kết quả vẫn được lưu."))] : [
      el("p", {}, online.length ? `Máy của anh/chị đang trực tuyến: ${online.map((m) => m.ten).join(", ")}.` : ms.length ? "Máy của anh/chị chưa trực tuyến. Mở chay.bat trên máy SAP2000; việc gửi đi sẽ chờ đến khi máy đó nối lại." : "Anh/chị chưa nối máy SAP2000 nào. Bấm Máy và hướng dẫn kết nối để thêm máy của mình."),
      el("div", { className: "row" }, live ? stop : el("button", { disabled: !ms.length, onclick: send(url, "Đang gửi…") }, "Gửi sang máy SAP2000 của tôi"),
        el("button", { className: "quiet", onclick: openMachines }, "Máy và hướng dẫn kết nối"))]),
      ...(j ? [el("h3", {}, "Lần chạy gần nhất"), table(["Trạng thái", "Nội dung", "Chạy trên", "Gửi lúc", "Xong lúc"], [[state(j.trang_thai), j.noi_dung, j.may, when(j.tao), j.xong ? when(j.xong) : ""]])] : []));
    timer = setTimeout(refresh, 5000);
  };
  queueMicrotask(refresh);
  return [box];
}

function openMachines() { show("sapbox"); say(""); $("sapview").replaceChildren(pages("link", ["Các máy đã nối", "Hướng dẫn kết nối", "Khi gặp lỗi"], (i) => [machineList, guide, trouble][i]())); }

function machineList() {
  const box = el("div", {}, el("p", {}, "Đang tải…")), name = el("input", { id: "mname", maxLength: 100, required: true, placeholder: "Ví dụ: Máy của tôi ở văn phòng" }), fresh = el("div", {}), all = isAdmin() && needToken;
  const refresh = async () => {
    clearTimeout(timer);
    try {
      const ms = await json("/machines");
      if (!box.isConnected) return;
      box.replaceChildren(ms.length ? table(["Tên máy", ...(all ? ["Người nối"] : []), "Trạng thái", "Lần cuối", "Thông tin", ""], ms.map((m) => [m.ten, ...(all ? [m.cua_toi ? "Tôi" : m.chu] : []), state(m.truc_tuyen ? "Trực tuyến" : "Ngoại tuyến"), when(m.lan_cuoi), m.thong_tin,
        el("button", { className: "quiet", onclick: (e) => { if (e.target.dataset.sure) busy(e.target, "Đang bỏ…", async () => { await post(`/machines/${m.id}/remove`); await refresh(); }); else { e.target.dataset.sure = "1"; e.target.textContent = "Bấm lần nữa để bỏ"; clearTimeout(timer); } } }, "Bỏ máy")])) : el("p", {}, "Chưa có máy nào."));
    } catch (e) { box.replaceChildren(el("p", { className: "s-bad" }, e.message)); }
    timer = setTimeout(refresh, 10000);
  };
  const form = el("form", { onsubmit: (e) => { e.preventDefault(); const b = form.querySelector("button"); busy(b, "Đang tạo khóa…", async () => {
    const m = await post("/machines", { ten: name.value });
    fresh.replaceChildren(secret(`Khóa của máy "${m.ten}". Khóa chỉ hiện một lần này, hãy dán ngay vào cai-dat.bat trên máy SAP2000:`, m.khoa));
    name.value = ""; await refresh(); }); } },
    el("label", { htmlFor: "mname" }, "Tên máy"), el("div", { className: "row" }, el("div", { className: "grow" }, name), el("button", {}, "Thêm máy")));
  queueMicrotask(refresh);
  return [el("p", {}, "Nối máy có SAP2000 của chính anh/chị. Việc anh/chị gửi chỉ chạy trên máy của anh/chị, không chạy trên máy của người khác."), box, el("h3", {}, "Thêm máy"), form, fresh];
}

function kitButton() { const b = el("button", { onclick: () => busy(b, "Đang tải…", () => save("/machines/kit", "sap-may-sap2000.zip")) }, "Tải chương trình nối máy"); return b; }

function guide() {
  return [
    el("p", {}, "Mỗi người nối máy có SAP2000 của mình, có thể chính là máy đang dùng. Máy ở đâu cũng được, chỉ cần có Internet. Máy này tự hỏi app xem có việc không, nên không phải mở cổng, không cần IP cố định, không cần VPN."),
    el("p", {}, "Các máy khác chỉ dùng trình duyệt để mở app, không cần cài gì. Ba app berthing, mooringloads và rcdesign do máy chủ gọi, không phụ thuộc máy của anh/chị."),
    el("div", { className: "alert" }, el("p", {}, "Phần tự điều khiển SAP2000 viết theo tài liệu của CSI nhưng chưa được thử trên SAP2000 thật, vì chưa có bản quyền. Lần chạy đầu hãy mở file .sdb để kiểm tra lại mô hình.")),
    el("h3", {}, "1. Chuẩn bị máy Windows"), steps(
      "Windows 10 hoặc 11 bản 64-bit, RAM từ 16 GB, còn trống khoảng 20 GB.",
      "Cài SAP2000 và kích hoạt bản quyền ngay trong SAP2000 trên máy đó. Không nhập mã kích hoạt vào app này và không gửi qua chat.",
      "Mở SAP2000 một lần bằng cách bấm chuột phải, chọn Run as administrator, rồi đóng lại, để Windows ghi nhận phần điều khiển từ chương trình khác.",
      ["Cài Python 3.12 bản 64-bit. Mở PowerShell và chạy: ", code("winget install -e --id Python.Python.3.12")]),
    el("h3", {}, "2. Cài chương trình nối"), el("p", {}, kitButton()), steps(
      ["Giải nén file zip vào một thư mục cố định trên máy SAP2000, ví dụ ", code("C:\\sap-may-sap2000"), "."],
      "Trong app, mở trang Các máy đã nối, đặt tên máy và bấm Thêm máy. App hiện khóa một lần duy nhất.",
      ["Trên máy SAP2000, mở ", code("cai-dat.bat"), ". Nhập địa chỉ app là ", code(direct.replace(/\/api$/, "") || location.origin), " rồi dán khóa. Màn hình không hiện chữ khi dán, đó là bình thường."],
      ["Mở ", code("kiem-tra.bat"), ". Chương trình thử nối app rồi mở SAP2000. Kết quả đúng là dòng \"Máy đã sẵn sàng\"."]),
    el("h3", {}, "3. Chạy hằng ngày"), steps(
      ["Mở ", code("chay.bat"), " và giữ cửa sổ đó. Trang Các máy đã nối sẽ hiện Trực tuyến."],
      "Trên máy bất kỳ, đăng nhập đúng tài khoản đã nối máy, mở hồ sơ của mình, bấm Tính, vào thẻ Mô hình và nội lực, trang Chạy trên máy SAP2000, bấm Gửi sang máy SAP2000 của tôi.",
      "Máy SAP2000 tự nhập mô hình, chạy phân tích, đọc nội lực và gửi về. App kiểm cân bằng tải rồi tính lại cốt thép, cọc và chuyển vị.",
      ["Mô hình .sdb được giữ ở ", code("Documents\\sap-mo-hinh"), " trên máy SAP2000 để kỹ sư mở xem."],
      "Trong lúc chạy, không đăng xuất Windows và tắt chế độ ngủ của máy. Khóa màn hình thì được."),
    el("h3", {}, "4. Bản quyền và an toàn"), steps(
      "Mỗi người dùng bản quyền SAP2000 của mình trên máy của mình. Không dùng chung một tài khoản app để nhiều người chạy qua một máy; nếu cần làm vậy, hãy hỏi CSI bằng văn bản trước.",
      "Khóa của máy chỉ lấy được mô hình của việc anh/chị gửi và trả kết quả, không mở được hồ sơ. Không gửi khóa cho người khác. Nghi bị lộ thì bấm Bỏ máy và tạo khóa mới.",
      "Mỗi máy chạy một việc mỗi lúc. Các việc gửi sau sẽ chờ."),
  ];
}
const trouble = () => [table(["Hiện tượng", "Cách xử lý"], [
  ["Máy hiện Ngoại tuyến", "Mở chay.bat và xem dòng cuối. Nếu báo không gọi được app, thử mở địa chỉ app bằng trình duyệt trên chính máy đó."],
  ["Đã gửi nhưng việc cứ chờ", "Việc chỉ chạy trên máy do chính tài khoản đang đăng nhập nối. Xem trang Các máy đã nối có máy đó và đang Trực tuyến không."],
  ["Khóa của máy không đúng hoặc đã bị bỏ", "Tạo khóa mới ở trang Các máy đã nối rồi chạy lại cai-dat.bat."],
  ["Không thấy SAP2000 trên máy này", "Mở SAP2000 một lần bằng Run as administrator, đóng lại, chạy lại kiem-tra.bat. Python phải là bản 64-bit."],
  ["SAP2000 báo lỗi khi khởi động", "Mở SAP2000 bằng tay. Nếu không mở được thì bản quyền chưa kích hoạt hoặc đang được dùng ở máy khác."],
  ["SAP2000 nhập file .s2k không đủ", "Mở file .s2k trong Documents\\sap-mo-hinh bằng File, Import, đọc bảng thông báo và gửi ảnh cho người phát triển."],
  ["Đứng lâu ở SAP2000 đang phân tích", "Xem màn hình máy SAP2000 có hộp thoại đang chờ bấm không."],
  ["Không cân bằng", "Mô hình nhập thiếu tải hoặc sai đơn vị. Không dùng kết quả này; gửi ảnh cho người phát triển."],
  ["Mất liên lạc quá 10 phút", "Máy đã ngủ, tắt hoặc mất mạng. Nếu cửa sổ chay.bat vẫn chạy thì cứ chờ, kết quả sẽ tự về. Nếu đã đóng thì mở lại rồi gửi lại."],
])];

function upload(input, path) {
  input.onchange = () => {
    const f = input.files[0];
    if (!f) return;
    const body = new FormData();
    body.append("file", f);
    input.value = "";
    busy(null, "Đang đọc file…", async () => { openProject(await json(path(), { method: "POST", body })); say("Đã nạp số liệu, đang tính…"); await compute(); say("Đã nạp số liệu và tính xong."); });
  };
}
upload($("file"), () => "/projects");
upload($("refile"), () => `/projects/${project.id}/upload`);
$("login").onsubmit = (e) => { e.preventDefault(); busy($("enter"), step || !$("user").value.includes("@") ? "Đang đăng nhập…" : "Đang kiểm tra email…", async () => {
  const name = $("user").value.trim();
  if (step !== "mat_khau" && !name.includes("@")) { ask("mat_khau"); return $("pass").focus(); }     // tên đăng nhập do quản trị cấp
  const t = await (step === "mat_khau" ? post("/login", { ten: name, mat_khau: $("pass").value }) : post("/email", { email: name, ...(step === "ma" ? { ma: $("code").value, nho: $("keep").checked } : {}) }));
  if (t.can) { say(""); ask(t.can, t.moi); return $(t.can === "mat_khau" ? "pass" : "code").focus(); }
  const keep = step === "ma" && $("keep").checked;
  $("login").reset(); await enter(t, keep); }); };
$("resend").onclick = () => busy($("resend"), "Đang gửi mã…", async () => { const t = await post("/email", { email: $("user").value.trim() }); say(""); ask(t.can, t.moi); });
$("user").oninput = () => { if (step) ask(""); };
$("setup").onsubmit = (e) => { e.preventDefault(); busy(e.submitter, "Đang tạo tài khoản…", async () => {
  const body = { ma: $("scode").value, ten: $("sname").value, mat_khau: same("spass", "spass2") };
  let t;
  try { t = await post("/setup", body); } catch (e) { await hello(); if (!needAdmin) { signOut(); show("login"); } throw e; }
  needAdmin = false; $("setup").reset(); await enter(t); say("Đã tạo tài khoản quản trị."); }); };
$("password").onsubmit = (e) => { e.preventDefault(); busy(e.submitter, "Đang lưu mật khẩu…", async () => {
  const t = await post("/me/password", { cu: $("pold").value, moi: same("pnew", "pnew2") });
  $("password").reset(); await enter(t); say("Đã lưu mật khẩu. Các phiên đăng nhập khác của tài khoản này đã hết hiệu lực."); }); };
$("logout").onclick = $("guest").onclick = () => { signOut(); busy(null, "Đang tải…", home); };
$("signin").onclick = () => { say(""); show("login"); $("user").focus(); };
$("mypass").onclick = () => { say(""); askPassword(`Tài khoản: ${me.ten}.`); };
$("accounts").onclick = openUsers;
$("pback").onclick = $("usersback").onclick = () => busy(null, "Đang tải…", home);
$("template").onclick = (e) => busy(e.target, "Đang tải…", () => save("/template", "Mau-so-lieu-dau-vao.xlsx"));
$("machines").onclick = openMachines;
$("sapback").onclick = () => busy(null, "Đang tải…", home);
$("back").onclick = () => busy(null, "Đang tải…", home);
$("run").onclick = (e) => busy(e.target, "Đang tính…", async () => { tab = "sum"; openProject(await json(`/projects/${project.id}/run`, { method: "POST" })); });
$("optimise").onclick = () => { tab = "opt"; draw(); };
$("export").onclick = (e) => busy(e.target, "Đang xuất…", () => save(`/projects/${project.id}/export`, `ket-qua-v${project.phien_ban}.xlsx`));
$("pdf").onclick = (e) => {
  const sheet = window.open("", "_blank");                    // phải mở ngay khi bấm, nếu không trình duyệt chặn
  busy(e.target, "Đang vẽ…", async () => {
    const path = `/projects/${project.id}/drawing.pdf`;
    if (!sheet) return save(path, `ban-ve-v${project.phien_ban}.pdf`);
    try { sheet.location = URL.createObjectURL(await (await call(path)).blob()); }
    catch (x) { sheet.close(); throw x; }
  });
};
$("dxf").onclick = (e) => busy(e.target, "Đang vẽ…", () => save(`/projects/${project.id}/drawing.dxf`, `ban-ve-v${project.phien_ban}.dxf`));
$("report").onclick = (e) => busy(e.target, "Đang soạn báo cáo…", () => save(`/projects/${project.id}/report.docx`, `bao-cao-v${project.phien_ban}.docx`));
busy(null, "Đang tải…", async () => {
  // Máy chủ chạy không có mã (thử trên máy cá nhân) thì vào thẳng danh sách
  await hello();
  if (needAdmin) show("setup"); else if (token || !needToken) await enter(); else await home();
});
