// The period chosen in the hire form is also the one whose hires are listed below it
const hireForm = document.getElementById("hire-form");
const periodSelect = document.getElementById("hire_period_id");
const hiresList = document.getElementById("hires-list");
const hireFormTitle = document.getElementById("hire-form-title");
const hireCancelBtn = document.getElementById("hire-cancel-edit");
let hires = [];
let accounts = [];
let editingHireId = null;

const PAY_CATEGORY_PATTERN = /sueldo|jornal|salario|planilla|mano de obra|trabajador/i;

function accountLabel(accountId) {
    const account = accounts.find(a => a.account_id === accountId);
    return account ? accountPath(account, accounts) : "";
}

function accountOptions(selectedId) {
    return accountTree(accounts).map(a =>
        `<option value="${a.account_id}"${a.account_id === selectedId ? " selected" : ""}>${escapeHtml(accountPath(a, accounts))}</option>`
    ).join("");
}

// earned = rate * units; what is left to pay is earned minus the advances
function finalPreview(h, units) {
    if (!(units > 0)) return "";
    const earned = Math.round(h.rate * units * 100) / 100;
    return `Ganado ${formatMoney(earned)} - adelantos ${formatMoney(h.total_advances)} = ` +
        `por pagar ${formatMoney(earned - h.total_advances)}`;
}

// The submit button says what will happen: pay the rest, or close with nothing left to pay
function updateFinalButton(button, h, units) {
    const toPay = Math.round((h.rate * units - h.total_advances) * 100) / 100;
    button.disabled = !(units > 0) || toPay < 0;
    button.textContent = !(units > 0) ? "Marcar paga completa"
        : toPay < 0 ? "Los adelantos superan lo ganado"
        : toPay === 0 ? "Marcar paga completa (los adelantos la cubren)"
        : `Pagar ${formatMoney(toPay)} y marcar paga completa`;
}

function finalSection(h) {
    const [one, many, unitsLabel] = PAY_UNITS[h.pay_type];
    // A monthly hire is usually paid for one month; a task hire for the tasks logged so far
    const defaultUnits = h.pay_type === "monthly" ? 1 : h.total_work || "";
    if (h.final_date) {
        const earned = h.final_amount + h.total_advances;
        return `
            <div class="small">
                Paga completa el ${formatDate(h.final_date)} · pago final <strong>${formatMoney(h.final_amount)}</strong><br>
                <span class="muted">${h.final_units} ${h.final_units === 1 ? one : many} · Ganado ${formatMoney(earned)} - adelantos ${formatMoney(h.total_advances)}</span>
            </div>
            <div class="actions">
                <button type="button" class="btn-sm" data-action="delete-final">Reabrir la paga</button>
            </div>`;
    }
    return `
        <form class="repayment-form final-form">
            <span class="small muted">Al terminar: cuántos ${many} se le pagan en total. Se descuentan los adelantos y la paga queda completa.</span>
            <label>${unitsLabel}
                <input type="number" step="0.01" min="0.01" class="final-units" value="${defaultUnits}"
                       placeholder="Cantidad de ${many}, no el monto" required>
            </label>
            <label>Fecha
                <input type="date" class="final-date" value="${todayISO()}" required>
            </label>
            <label>Paga desde la cuenta
                <select class="final-account">${accountOptions(h.account_id)}</select>
            </label>
            <span class="small muted final-preview">${finalPreview(h, defaultUnits)}</span>
            <button type="submit" class="btn-primary btn-sm final-submit">Marcar paga completa</button>
        </form>`;
}

setupCrudPage({
    resource: "/workers",
    idField: "worker_id",
    label: "trabajador",
    columns: 3,
    readForm: () => ({
        name: document.getElementById("worker_name").value.trim(),
        type: document.getElementById("worker_type").value.trim() || null,
    }),
    fillForm: w => {
        document.getElementById("worker_name").value = w.name;
        document.getElementById("worker_type").value = w.type || "";
    },
    renderRow: w => `<td>${escapeHtml(w.name)}</td><td class="muted">${escapeHtml(w.type)}</td>`,
    afterLoad: workers => {
        workersList = workers;
        fillSelect("hire_worker_id", workers, "worker_id", w => w.type ? `${w.name} (${w.type})` : w.name);
        // Types already used, suggested while typing so the same type isn't spelled two ways
        const types = [...new Set(workers.map(w => w.type).filter(Boolean))].sort();
        document.getElementById("worker-types").innerHTML = types.map(t => `<option value="${escapeHtml(t)}">`).join("");
        if (accounts.length) loadHires(); // a renamed worker shows up with the new name; init() does the first load
    },
});

// Task hires log the tasks done as they go, so what is owed is known before the end
function workSection(h) {
    const owed = Math.round((h.rate * h.total_work - h.total_advances) * 100) / 100;
    const workItems = h.work.map(w => `
        <li>
            <span>${formatDate(w.date)}</span>
            <span class="nowrap">
                ${w.units} ${w.units === 1 ? "tarea" : "tareas"}
                ${h.final_date ? "" : `<button type="button" class="btn-icon" data-action="delete-work" data-work-id="${w.work_id}"
                        title="Eliminar registro" aria-label="Eliminar registro de tareas">×</button>`}
            </span>
        </li>
    `).join("");
    return `
        <div class="small">
            Tareas hechas: <strong>${h.total_work}</strong> ·
            ${owed >= 0 ? `Le debemos: <strong>${formatMoney(owed)}</strong>` : `Adelantado de más: <strong>${formatMoney(-owed)}</strong>`}
        </div>
        ${h.work.length ? `
            <details>
                <summary>Detalle de tareas (${h.work.length})</summary>
                <ul class="repayment-list">${workItems}</ul>
            </details>` : ""}
        ${h.final_date ? "" : `
            <form class="repayment-form work-form">
                <label>Tareas hechas
                    <input type="number" step="0.01" min="0.01" class="work-units" required>
                </label>
                <label>Fecha
                    <input type="date" class="work-date" value="${todayISO()}" required>
                </label>
                <button type="submit" class="btn-sm">Registrar tareas</button>
            </form>`}`;
}

function renderHireCard(h) {
    const isTask = h.pay_type === "task";
    const advanceItems = h.advances.map(a => `
        <li>
            <span>${formatDate(a.date)}${a.units ? ` · ${a.units} ${a.units === 1 ? "tarea" : "tareas"}` : ""}</span>
            <span class="nowrap">
                ${formatMoney(a.amount)}
                <button type="button" class="btn-icon" data-action="delete-advance" data-advance-id="${a.advance_id}"
                        title="Eliminar adelanto" aria-label="Eliminar adelanto">×</button>
            </span>
        </li>
    `).join("");

    return `
        <article class="loan-card" data-hire-id="${h.hire_id}">
            <div class="loan-card-head">
                <div>
                    <h3>${escapeHtml(h.worker_name)}${h.worker_type ? ` <span class="muted small">${escapeHtml(h.worker_type)}</span>` : ""}</h3>
                    <div class="muted small">Ingreso ${formatDate(h.start_date)} · Salida ${h.end_date ? formatDate(h.end_date) : "Indefinido"}</div>
                </div>
                ${h.final_date ? `<span class="badge badge-paid">Paga completa</span>` : ""}
            </div>
            ${h.description ? `<div>${escapeHtml(h.description)}</div>` : ""}
            ${h.notes ? `<div class="muted small">${escapeHtml(h.notes)}</div>` : ""}
            <div class="small">${PAY_TYPE_LABELS[h.pay_type]} · ${formatMoney(h.rate)} por ${PAY_UNITS[h.pay_type][0]} · ${escapeHtml(accountLabel(h.account_id))}</div>
            <div class="small">Adelantos: <strong>${formatMoney(h.total_advances)}</strong></div>
            ${isTask ? workSection(h) : ""}

            ${h.advances.length ? `
                <details>
                    <summary>Detalle de adelantos (${h.advances.length})</summary>
                    <ul class="repayment-list">${advanceItems}</ul>
                </details>` : ""}

            ${h.final_date ? "" : `
                <form class="repayment-form advance-form">
                    <label>Adelanto (S/)
                        <input type="number" step="0.01" min="0.01" class="advance-amount" required>
                    </label>
                    ${isTask ? `
                    <label>o por tareas
                        <input type="number" step="0.01" min="0.01" class="advance-units"
                               title="Se paga la tarifa por cada tarea">
                    </label>` : ""}
                    <label>Fecha
                        <input type="date" class="advance-date" value="${todayISO()}" required>
                    </label>
                    <label>Paga desde la cuenta
                        <select class="advance-account">${accountOptions(h.account_id)}</select>
                    </label>
                    <button type="submit" class="btn-primary btn-sm">Registrar adelanto</button>
                </form>`}

            ${finalSection(h)}

            <div class="actions">
                <button type="button" class="btn-sm" data-action="edit">Editar</button>
                <button type="button" class="btn-sm btn-danger" data-action="delete-hire">Eliminar</button>
            </div>
        </article>
    `;
}

async function loadHires() {
    if (!periodSelect.value) {
        hiresList.innerHTML = `<p class="muted">Crea primero un período.</p>`;
        return;
    }
    const data = await withErrorToast(() => api(`/hires?period_id=${periodSelect.value}`));
    if (!data) return;
    hires = data;
    const total = hires.reduce((sum, h) => sum + h.total_advances, 0);
    document.getElementById("hires-summary").textContent =
        `${hires.length} contratación(es) · Adelantos: ${formatMoney(total)}`;
    hiresList.innerHTML = hires.length
        ? hires.map(renderHireCard).join("")
        : `<p class="muted">Aún no hay contrataciones en este período.</p>`;
    initDateInputs(hiresList);
    hiresList.querySelectorAll(".final-form").forEach(form => {
        const hire = hires.find(h => h.hire_id === Number(form.closest(".loan-card").dataset.hireId));
        updateFinalButton(form.querySelector(".final-submit"), hire, parseFloat(form.querySelector(".final-units").value));
    });
}

function setEditingHire(hire) {
    editingHireId = hire ? hire.hire_id : null;
    hireFormTitle.textContent = hire ? "Editar contratación" : "Nueva contratación";
    hireCancelBtn.hidden = !hire;
    hireForm.closest(".card").classList.toggle("editing", !!hire);
    const period = periodSelect.value;
    hireForm.reset();
    periodSelect.value = period;
    setDefaultCategory();
    if (hire) {
        document.getElementById("hire_worker_id").value = hire.worker_id;
        setDateValue("hire_start", hire.start_date);
        setDateValue("hire_end", hire.end_date);
        document.getElementById("hire_description").value = hire.description || "";
        document.getElementById("hire_notes").value = hire.notes || "";
        document.getElementById("hire_pay_type").value = hire.pay_type;
        document.getElementById("hire_rate").value = hire.rate;
        document.getElementById("hire_account_id").value = hire.account_id;
        document.getElementById("hire_category_id").value = hire.category_id;
        hireForm.scrollIntoView({ behavior: "smooth", block: "start" });
    }
}

hireForm.addEventListener("submit", async event => {
    event.preventDefault();
    const isEdit = editingHireId !== null;
    const ok = await withErrorToast(() => api(isEdit ? `/hires/${editingHireId}` : "/hires", {
        method: isEdit ? "PUT" : "POST",
        body: {
            worker_id: Number(document.getElementById("hire_worker_id").value),
            period_id: Number(periodSelect.value),
            account_id: Number(document.getElementById("hire_account_id").value),
            category_id: Number(document.getElementById("hire_category_id").value),
            pay_type: document.getElementById("hire_pay_type").value,
            rate: parseFloat(document.getElementById("hire_rate").value),
            description: document.getElementById("hire_description").value.trim() || null,
            notes: document.getElementById("hire_notes").value.trim() || null,
            start_date: document.getElementById("hire_start").value,
            end_date: document.getElementById("hire_end").value || null,
        },
    }));
    if (!ok) return;
    toast(isEdit ? "Cambios guardados" : "Contratación creada");
    setEditingHire(null);
    loadHires();
});

hireCancelBtn.addEventListener("click", () => setEditingHire(null));
periodSelect.addEventListener("change", () => { setEditingHire(null); loadHires(); });

hiresList.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.target;
    const hireId = form.closest(".loan-card").dataset.hireId;
    if (form.classList.contains("advance-form")) {
        // Given as tasks, the server prices them; the amount shown is only a preview
        const units = parseFloat(form.querySelector(".advance-units")?.value);
        const ok = await withErrorToast(() => api(`/hires/${hireId}/advances`, {
            method: "POST",
            body: {
                account_id: Number(form.querySelector(".advance-account").value),
                ...(units > 0 ? { units } : { amount: parseFloat(form.querySelector(".advance-amount").value) }),
                date: form.querySelector(".advance-date").value,
            },
        }));
        if (ok) { toast("Adelanto registrado"); loadHires(); }
    } else if (form.classList.contains("work-form")) {
        const ok = await withErrorToast(() => api(`/hires/${hireId}/work`, {
            method: "POST",
            body: {
                units: parseFloat(form.querySelector(".work-units").value),
                date: form.querySelector(".work-date").value,
            },
        }));
        if (ok) { toast("Tareas registradas"); loadHires(); }
    } else {
        const hire = hires.find(h => h.hire_id === Number(hireId));
        const units = parseFloat(form.querySelector(".final-units").value);
        if (!confirm(`${finalPreview(hire, units)}\n\n¿Marcar la paga como completa?`)) return;
        const result = await withErrorToast(() => api(`/hires/${hireId}/final_payment`, {
            method: "POST",
            body: {
                account_id: Number(form.querySelector(".final-account").value),
                units,
                date: form.querySelector(".final-date").value,
            },
        }));
        if (result) {
            toast(result.final_amount ? `Paga completa; pago final de ${formatMoney(result.final_amount)}` : "Paga completa");
            loadHires();
        }
    }
});

hiresList.addEventListener("input", event => {
    const card = event.target.closest(".loan-card");
    const hire = hires.find(h => h.hire_id === Number(card?.dataset.hireId));
    // An advance in tasks fills in its amount; typing an amount drops the tasks
    if (event.target.classList.contains("advance-units")) {
        const units = parseFloat(event.target.value);
        card.querySelector(".advance-amount").value = units > 0 ? (Math.round(hire.rate * units * 100) / 100).toFixed(2) : "";
        return;
    }
    if (event.target.classList.contains("advance-amount")) {
        const unitsInput = card.querySelector(".advance-units");
        if (unitsInput) unitsInput.value = "";
        return;
    }
    // Shows earned - advances while the units are typed
    if (!event.target.classList.contains("final-units")) return;
    const units = parseFloat(event.target.value);
    card.querySelector(".final-preview").textContent = finalPreview(hire, units);
    updateFinalButton(card.querySelector(".final-submit"), hire, units);
});

hiresList.addEventListener("click", async event => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const hireId = Number(button.closest(".loan-card").dataset.hireId);
    const hire = hires.find(h => h.hire_id === hireId);

    if (button.dataset.action === "edit") {
        setEditingHire(hire);
    } else if (button.dataset.action === "delete-advance") {
        if (!confirm("¿Eliminar este adelanto?")) return;
        const ok = await withErrorToast(() =>
            api(`/hires/${hireId}/advances/${button.dataset.advanceId}`, { method: "DELETE" }));
        if (ok) { toast("Adelanto eliminado"); loadHires(); }
    } else if (button.dataset.action === "delete-work") {
        if (!confirm("¿Eliminar este registro de tareas?")) return;
        const ok = await withErrorToast(() =>
            api(`/hires/${hireId}/work/${button.dataset.workId}`, { method: "DELETE" }));
        if (ok) { toast("Registro eliminado"); loadHires(); }
    } else if (button.dataset.action === "delete-final") {
        if (!confirm("¿Reabrir la paga? Se anula el pago final y su movimiento.")) return;
        const ok = await withErrorToast(() => api(`/hires/${hireId}/final_payment`, { method: "DELETE" }));
        if (ok) { toast("Paga reabierta"); loadHires(); }
    } else if (button.dataset.action === "delete-hire") {
        if (!confirm(`¿Eliminar la contratación de "${hire.worker_name}", sus adelantos, su pago final y sus movimientos?`)) return;
        const ok = await withErrorToast(() => api(`/hires/${hireId}`, { method: "DELETE" }));
        if (ok) {
            toast("Contratación eliminada");
            if (editingHireId === hireId) setEditingHire(null);
            loadHires();
        }
    }
});

// --- Tabs ---

const tabs = document.querySelectorAll(".tabs [data-tab]");

function showTab(name) {
    tabs.forEach(t => t.setAttribute("aria-selected", String(t.dataset.tab === name)));
    document.querySelectorAll("[data-panel]").forEach(p => { p.hidden = p.dataset.panel !== name; });
    try { localStorage.setItem("workersTab", name); } catch { /* storage unavailable */ }
    if (name === "list") loadList();
}

tabs.forEach(t => t.addEventListener("click", () => showTab(t.dataset.tab)));
// Editing from the catalog fills the form in the "new worker" tab; capture runs before crud.js
document.getElementById("crud-body").addEventListener("click", event => {
    if (event.target.closest('button[data-action="edit"]')) showTab("new");
}, true);

// --- List of hires by owner, account and period ---

function hireStatus(h) {
    if (h.final_date) return `Paga completa (${formatMoney(h.final_amount)})`;
    if (h.pay_type !== "task") return "Abierta";
    const owed = Math.round((h.rate * h.total_work - h.total_advances) * 100) / 100;
    return owed >= 0 ? `Le debemos ${formatMoney(owed)}` : `Adelantado de más ${formatMoney(-owed)}`;
}

async function loadList() {
    const params = new URLSearchParams();
    for (const [key, id] of [["owner_id", "list_owner_id"], ["account_id", "list_account_id"], ["period_id", "list_period_id"]]) {
        const value = document.getElementById(id).value;
        if (value) params.set(key, value);
    }
    const body = document.getElementById("list-body");
    const rows = await withErrorToast(() => api(`/hires?${params}`));
    if (!rows) {
        body.innerHTML = emptyRow(10, "No se pudieron cargar los datos");
        return;
    }
    body.innerHTML = rows.length ? rows.map(h => `
        <tr>
            <td>${escapeHtml(h.worker_name)}</td>
            <td class="muted">${escapeHtml(h.worker_type)}</td>
            <td>${escapeHtml(h.period_name)}</td>
            <td>${escapeHtml(h.owner_name)}</td>
            <td>${escapeHtml(accountLabel(h.account_id) || h.account_name)}</td>
            <td>${PAY_TYPE_LABELS[h.pay_type]} · ${formatMoney(h.rate)}</td>
            <td class="nowrap">${formatDate(h.start_date)}</td>
            <td class="nowrap">${h.end_date ? formatDate(h.end_date) : "Indefinido"}</td>
            <td class="num">${formatMoney(h.total_advances)}</td>
            <td>${hireStatus(h)}</td>
        </tr>`).join("") : emptyRow(10, "No hay contrataciones con estos filtros");
}

document.getElementById("list-filters").addEventListener("change", loadList);

let payCategories = [];

let workersList = [];

// The worker's type picks its trabajador sub-category ("cocinera" -> "cocinero", "perforista" -> "perforista");
// without a match, the first pay-like category
function setDefaultCategory() {
    const worker = workersList.find(w => w.worker_id === Number(document.getElementById("hire_worker_id").value));
    const stem = worker?.type?.slice(0, -1);
    const preferred = (stem && payCategories.find(c => c.parent_category_id && c.name.startsWith(stem)))
        || payCategories.find(c => PAY_CATEGORY_PATTERN.test(c.name));
    if (preferred) document.getElementById("hire_category_id").value = preferred.category_id;
}

document.getElementById("hire_worker_id").addEventListener("change", () => {
    if (editingHireId === null) setDefaultCategory();
});

async function init() {
    const data = await withErrorToast(() =>
        Promise.all([api("/periods"), api("/owners"), api("/accounts"), api("/categories")]));
    if (data) {
        const [periods, owners, , categories] = data;
        accounts = data[2];
        fillSelect(periodSelect, periods, "period_id", "name");
        // The hire's owner is its account's owner
        fillSelect("hire_account_id", accountTree(accounts), "account_id", a => accountPath(a, accounts));
        fillSelect("list_owner_id", owners, "owner_id", "name", "Todos");
        // Sub-accounts indented; picking an account includes its sub-accounts
        fillSelect("list_account_id", accountTree(accounts), "account_id",
            a => a.parent_account_id ? `\u00a0\u00a0\u00a0${a.name}` : accountPath(a, accounts), "Todas");
        fillSelect("list_period_id", periods, "period_id", "name", "Todos");
        // Paying a worker is an outflow
        payCategories = categories.filter(c => c.type === "expense");
        fillCategorySelect("hire_category_id", payCategories);
        setDefaultCategory();
    }
    loadHires();
}

// Picked before the data arrives, so the four panels never show at once
let savedTab = null;
try { savedTab = localStorage.getItem("workersTab"); } catch { /* storage unavailable */ }
showTab([...tabs].some(t => t.dataset.tab === savedTab) ? savedTab : "hires");
init();
