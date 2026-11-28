// The backend serves these pages too, so the API lives at the same address
const API_URL = "";

const NAV_LINKS = [
    ["dashboard.html", "Resumen"],
    ["index.html", "Movimientos"],
    ["workers.html", "Trabajadores"],
    ["loans.html", "Préstamos"],
    ["report.html", "Reporte"],
];

// Less used pages, shown as icons in the left rail
const NAV_MORE_LINKS = [
    ["owners.html", "Propietarios y cuentas", '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-4 3-6 6-6s6 2 6 6M16 5a3.5 3.5 0 010 7M18 14c2 1 3 3 3 6"/>'],
    ["periods.html", "Períodos", '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M8 3v4M16 3v4"/>'],
    ["category.html", "Categorías", '<rect x="4" y="4" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="2"/>'],
    ["catalog.html", "Catálogo", '<path d="M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4"/>'],
    ["products.html", "Productos", '<path d="M5 8h14l-1 12H6zM9 10V7a3 3 0 016 0v3"/>'],
];

const TYPE_LABELS = { income: "Ingreso", expense: "Gasto", transfer: "Transferencia" };

const ACCOUNT_TYPE_LABELS = {
    debit: "Débito",
    credit: "Crédito",
    investment: "Inversión",
    cash: "Efectivo",
    salary: "Sueldo",
};

// Where a generated movement is managed, and its label
const GENERATED_BY = {
    loan: ["loans.html", "Préstamo"],
    repayment: ["loans.html", "Pago de préstamo"],
    advance: ["workers.html", "Adelanto"],
    final_payment: ["workers.html", "Pago final"],
};

const PAY_TYPE_LABELS = { monthly: "Mensual", task: "Por tarea" };
// What one unit of rate is: singular, plural and the label of the units input of the final payment
const PAY_UNITS = {
    monthly: ["mes", "meses", "Meses trabajados"],
    task: ["tarea", "tareas", "Tareas hechas"],
};

const LOAN_STATUS_LABELS = {
    active: "Activo",
    partially_paid: "Pago parcial",
    paid: "Pagado",
};

// --- API ---

function describeError(detail) {
    if (!detail) return "Error desconocido";
    if (typeof detail === "string") return detail;
    // FastAPI validation errors: [{loc: [...], msg: "..."}]
    if (Array.isArray(detail)) {
        return detail.map(d => {
            const field = (d.loc || []).filter(p => p !== "body").join(" → ");
            return field ? `${field}: ${d.msg}` : d.msg;
        }).join("\n");
    }
    return JSON.stringify(detail);
}

async function api(path, options = {}) {
    const init = { ...options };
    if (init.body !== undefined && typeof init.body !== "string") {
        init.body = JSON.stringify(init.body);
        init.headers = { "Content-Type": "application/json", ...(init.headers || {}) };
    }

    let response;
    try {
        response = await fetch(`${API_URL}${path}`, init);
    } catch {
        throw new Error("No se pudo conectar con el servidor. ¿Está corriendo el backend?");
    }

    const data = await response.json().catch(() => null);
    if (response.status === 401 && !location.pathname.endsWith("login.html")) {
        location.href = "login.html";
        return new Promise(() => {});  // the page is leaving; don't show an error meanwhile
    }
    if (!response.ok) {
        throw new Error(describeError(data && data.detail));
    }
    return data;
}

// Runs an async action and shows a toast on failure; returns undefined on error
async function withErrorToast(fn) {
    try {
        return await fn();
    } catch (err) {
        toast(err.message, "error");
    }
}

// --- Formatting ---

const moneyFormatter = new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" });

function formatMoney(value) {
    return moneyFormatter.format(Number(value) || 0);
}

// Unit prices keep up to 4 decimals (1000 nails for S/ 4 = S/ 0.004 each)
const unitPriceFormatter = new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN", maximumFractionDigits: 4 });

function formatUnitPrice(value) {
    return unitPriceFormatter.format(Number(value) || 0);
}

function formatDate(isoDate) {
    if (!isoDate) return "";
    const [y, m, d] = isoDate.split("-");
    return `${d}/${m}/${y}`;
}

function amountClass(value) {
    if (value > 0) return "amount-positive";
    if (value < 0) return "amount-negative";
    return "";
}

function escapeHtml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

// Local date (toISOString would return tomorrow after 19:00 in Peru)
function todayISO() {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60000;
    return new Date(now - offset).toISOString().slice(0, 10);
}

// --- Date inputs ---
// Native date inputs follow the browser locale (often mm/dd/yyyy). flatpickr shows and accepts
// dd/mm/aaaa in a visible text input while the original input keeps the ISO value sent to the API.

function initDateInputs(root = document) {
    if (typeof flatpickr === "undefined") return; // CDN unavailable: keep the native inputs
    root.querySelectorAll('input[type="date"]').forEach(input => {
        const fp = flatpickr(input, {
            locale: (flatpickr.l10ns && flatpickr.l10ns.es) || "default",
            dateFormat: "Y-m-d",
            altInput: true,
            altFormat: "d/m/Y",
            allowInput: true,
            disableMobile: true,
        });
        fp.altInput.placeholder = "dd/mm/aaaa";
        fp.altInput.inputMode = "numeric";
        fp.altInput.addEventListener("input", event => maskDate(event, fp));
        const ariaLabel = input.getAttribute("aria-label");
        if (ariaLabel) fp.altInput.setAttribute("aria-label", ariaLabel);
        // The original input is now type=hidden, which form.reset() does not clear
        input.form?.addEventListener("reset", () => fp.clear(false));
    });
}

// Typing 22052026 shows 22/05/2026: the slashes appear after the day and the month,
// and the date is set as soon as the 8 digits are in. Deleting is left alone.
function maskDate(event, fp) {
    if (event.inputType?.startsWith("delete")) return;
    const input = event.target;
    const digits = input.value.replace(/\D/g, "").slice(0, 8);
    input.value = formatDateDigits(digits);
    if (digits.length === 8) fp.setDate(input.value, true, "d/m/Y");
}

function formatDateDigits(digits) {
    if (digits.length < 2) return digits;
    if (digits.length < 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
    return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

// Assign an ISO date (yyyy-mm-dd) to a date input, enhanced or native
function setDateValue(input, isoDate) {
    if (typeof input === "string") input = document.getElementById(input);
    if (input._flatpickr) input._flatpickr.setDate(isoDate || null, false);
    else input.value = isoDate || "";
}

// --- Accounts ---
// An account may hold sub-accounts (one level). The API sorts accounts by owner and name.

// Each top-level account followed by its sub-accounts
function accountTree(accounts) {
    return accounts.filter(a => !a.parent_account_id)
        .flatMap(top => [top, ...accounts.filter(a => a.parent_account_id === top.account_id)]);
}

// "owner / account / sub-account"
function accountPath(account, accounts) {
    const parent = accounts.find(a => a.account_id === account.parent_account_id);
    return [account.owner_name, parent?.name, account.name].filter(Boolean).join(" / ");
}

// --- DOM helpers ---

function fillSelect(select, items, valueField, labelField, placeholder = null) {
    if (typeof select === "string") select = document.getElementById(select);
    const keep = select.value;
    select.innerHTML = "";
    if (placeholder !== null) {
        select.appendChild(new Option(placeholder, ""));
    }
    items.forEach(item => {
        const label = typeof labelField === "function" ? labelField(item) : item[labelField];
        select.appendChild(new Option(label, item[valueField]));
    });
    if (keep && [...select.options].some(o => o.value === keep)) select.value = keep;
}

// Each top-level category followed by its sub-categories
function categoryTree(categories) {
    const tops = categories.filter(c => !c.parent_category_id);
    const orphans = categories.filter(c => c.parent_category_id && !tops.some(t => t.category_id === c.parent_category_id));
    return [...tops.flatMap(t => [t, ...categories.filter(c => c.parent_category_id === t.category_id)]), ...orphans];
}

// "trabajador / cocinero" for a sub-category, the name otherwise
function categoryLabel(category, categories) {
    const parent = categories.find(c => c.category_id === category.parent_category_id);
    return parent ? `${parent.name} / ${category.name}` : category.name;
}

// Category <select> grouped by type (Gasto / Ingreso / Transferencia)
function fillCategorySelect(select, categories, placeholder = null) {
    if (typeof select === "string") select = document.getElementById(select);
    select.innerHTML = "";
    if (placeholder !== null) select.appendChild(new Option(placeholder, ""));
    ["expense", "income", "transfer"].forEach(type => {
        const group = categories.filter(c => c.type === type);
        if (!group.length) return;
        const optgroup = document.createElement("optgroup");
        optgroup.label = TYPE_LABELS[type];
        categoryTree(group).forEach(c => optgroup.appendChild(new Option(categoryLabel(c, categories), c.category_id)));
        select.appendChild(optgroup);
    });
}

function emptyRow(colspan, message) {
    return `<tr class="empty-row"><td colspan="${colspan}">${escapeHtml(message)}</td></tr>`;
}

function toast(message, type = "success") {
    let container = document.getElementById("toast-container");
    if (!container) {
        container = document.createElement("div");
        container.id = "toast-container";
        container.setAttribute("role", "status");
        container.setAttribute("aria-live", "polite");
        document.body.appendChild(container);
    }
    const el = document.createElement("div");
    el.className = `toast toast-${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.classList.add("toast-hide"), type === "error" ? 6000 : 3000);
    setTimeout(() => el.remove(), type === "error" ? 6400 : 3400);
}

// --- Navigation ---

async function renderNav() {
    const nav = document.getElementById("main-nav");
    if (!nav) return;
    const page = location.pathname.split("/").pop() || "index.html";
    const user = await withErrorToast(() => api("/me"));
    if (!user) return;
    // The backend lists the pages a limited user may open; no list means all of them
    const allowed = href => !user.pages || user.pages.includes(href);
    if (!allowed(page)) {
        location.href = "index.html";
        return;
    }

    const link = ([href, label]) =>
        `<a href="${href}"${href === page ? ' class="active" aria-current="page"' : ""}>${label}</a>`;
    const links = NAV_LINKS.filter(([href]) => allowed(href)).map(link).join("");
    const more = NAV_MORE_LINKS.filter(([href]) => allowed(href));

    nav.innerHTML = `
        ${links}
        <button type="button" class="logout" title="Cerrar sesión de ${escapeHtml(user.username)}">Salir</button>
    `;

    nav.querySelector(".logout").addEventListener("click", async () => {
        await withErrorToast(() => api("/logout", { method: "POST" }));
        location.href = "login.html";
    });

    if (more.length) {
        const rail = document.createElement("nav");
        rail.className = "rail";
        rail.setAttribute("aria-label", "Más opciones");
        rail.innerHTML = more.map(([href, label, icon]) =>
            `<a href="${href}" title="${label}" aria-label="${label}"${href === page ? ' class="active" aria-current="page"' : ""}>` +
            `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></a>`).join("");
        document.querySelector(".topbar").after(rail);
        document.body.classList.add("has-rail");
    }
}

renderNav();
initDateInputs();
