let editingMovementId = null;
let catalogItems = [];
let categoriesList = [];
const UNITS = ["un", "kg", "g", "l", "ml", "paquete", "caja", "docena"];

function categoryById(id) {
    return categoriesList.find(c => c.category_id === Number(id));
}

// --- Purchase item row (nested inside a detail row) ---

// `initial` = loading a saved item: don't recompute the amount or move focus
function addPurchaseItemRow(container, item = {}, onChange = () => {}, { initial = false } = {}) {
    const itemRow = document.createElement("div");
    itemRow.className = "item-row";
    if (item.catalog_item_id) itemRow.dataset.catalogItemId = item.catalog_item_id;

    const units = UNITS.includes(item.unit) || !item.unit ? UNITS : [item.unit, ...UNITS];
    itemRow.innerHTML = `
        <input type="text" class="item-name" placeholder="Producto" maxlength="100" aria-label="Producto">
        <input type="number" class="item-quantity" placeholder="Cant." step="0.001" min="0" aria-label="Cantidad">
        <select class="item-unit" aria-label="Unidad">
            ${units.map(u => `<option>${escapeHtml(u)}</option>`).join("")}
        </select>
        <input type="number" class="item-unit-price" placeholder="P. unit." step="0.0001" min="0" aria-label="Precio unitario">
        <input type="number" class="item-total" placeholder="Total" step="0.01" min="0" aria-label="Total">
        <button type="button" class="btn-icon" title="Quitar producto" aria-label="Quitar producto">×</button>
    `;

    const nameInput = itemRow.querySelector(".item-name");
    const qtyInput = itemRow.querySelector(".item-quantity");
    const unitSelect = itemRow.querySelector(".item-unit");
    const priceInput = itemRow.querySelector(".item-unit-price");
    const totalInput = itemRow.querySelector(".item-total");

    nameInput.value = item.name || "";
    qtyInput.value = item.quantity ?? 1;
    unitSelect.value = item.unit || "un";
    priceInput.value = item.unit_price ?? "";
    totalInput.value = item.total ?? "";

    function autoCalcTotal() {
        const qty = parseFloat(qtyInput.value);
        const price = parseFloat(priceInput.value);
        if (!isNaN(qty) && !isNaN(price)) {
            totalInput.value = (qty * price).toFixed(2);
        }
        onChange();
    }

    qtyInput.addEventListener("input", autoCalcTotal);
    priceInput.addEventListener("input", autoCalcTotal);
    totalInput.addEventListener("input", onChange);
    itemRow.querySelector(".btn-icon").addEventListener("click", () => { itemRow.remove(); onChange(); });

    container.appendChild(itemRow);
    if (initial) return;
    onChange();
    if (!item.name) nameInput.focus();
}

function readPurchaseItem(itemRow) {
    const name = itemRow.querySelector(".item-name").value.trim();
    const total = parseFloat(itemRow.querySelector(".item-total").value);
    const quantity = parseFloat(itemRow.querySelector(".item-quantity").value) || 1;
    let unitPrice = parseFloat(itemRow.querySelector(".item-unit-price").value);
    // Allow entering only the total: derive the unit price from it
    if (isNaN(unitPrice) || unitPrice <= 0) unitPrice = total / quantity;

    return {
        catalog_item_id: itemRow.dataset.catalogItemId ? Number(itemRow.dataset.catalogItemId) : null,
        name,
        quantity,
        unit: itemRow.querySelector(".item-unit").value,
        unit_price: Math.round(unitPrice * 10000) / 10000,
        total,
    };
}

// --- Detail row (category + amount + nested purchase items) ---

function recalcGlobalTotal() {
    let sum = 0;
    document.querySelectorAll("#detail-rows .detail-row").forEach(row => {
        sum += signedAmountOf(row);
    });
    const display = document.getElementById("global-total-display");
    display.textContent = formatMoney(sum);
    display.className = amountClass(sum);
}

function signedAmountOf(row) {
    const amount = Math.abs(parseFloat(row.querySelector(".detail-amount").value)) || 0;
    return Number(row.querySelector(".detail-sign").value) * amount;
}

function addDetailRow(detail = {}) {
    const container = document.getElementById("detail-rows");
    const row = document.createElement("div");
    row.className = "detail-row";
    row.innerHTML = `
        <div class="detail-row-main">
            <label>Categoría <select class="detail-category" required></select></label>
            <label>Tipo
                <select class="detail-sign">
                    <option value="-1">− Salida</option>
                    <option value="1">+ Entrada</option>
                </select>
            </label>
            <label>Monto (S/) <input type="number" class="detail-amount" step="0.01" min="0" placeholder="0.00"></label>
            <label>Nota del detalle <input type="text" class="detail-description" maxlength="100" placeholder="Opcional"></label>
            <button type="button" class="btn-icon detail-remove" title="Quitar categoría" aria-label="Quitar categoría">×</button>
        </div>
        <div class="items-section">
            <div class="items-container"></div>
            <div class="items-toolbar">
                <select class="catalog-select" aria-label="Agregar desde catálogo"></select>
                <button type="button" class="btn-ghost btn-sm add-item">+ Producto manual</button>
            </div>
        </div>
    `;

    const categorySelect = row.querySelector(".detail-category");
    const signSelect = row.querySelector(".detail-sign");
    const amountInput = row.querySelector(".detail-amount");
    const descriptionInput = row.querySelector(".detail-description");
    const catalogSelect = row.querySelector(".catalog-select");
    const itemsContainer = row.querySelector(".items-container");

    fillCategorySelect(categorySelect, categoriesList);
    if (detail.category_id) categorySelect.value = detail.category_id;
    descriptionInput.value = detail.description || "";

    // Income/expense categories force the sign; only transfers let the user pick
    function syncCategory() {
        const category = categoryById(categorySelect.value);
        const type = category ? category.type : "expense";
        row.classList.remove("type-income", "type-expense", "type-transfer");
        row.classList.add(`type-${type}`);
        if (type === "income") signSelect.value = "1";
        if (type === "expense") signSelect.value = "-1";
        signSelect.disabled = type !== "transfer";

        catalogSelect.innerHTML = "";
        catalogSelect.appendChild(new Option("+ Agregar desde catálogo…", ""));
        catalogItems
            .filter(item => item.category_id === Number(categorySelect.value))
            .forEach(item => catalogSelect.appendChild(new Option(`${item.name} (${item.unit})`, item.catalog_item_id)));
        catalogSelect.hidden = catalogSelect.options.length === 1;
        recalcGlobalTotal();
    }

    // Editing purchase items fills the amount with their sum (still editable, e.g. for discounts)
    function recalcAmount() {
        if (itemsContainer.querySelector(".item-row")) {
            let sum = 0;
            itemsContainer.querySelectorAll(".item-total").forEach(t => {
                const v = parseFloat(t.value);
                if (!isNaN(v)) sum += Math.abs(v);
            });
            amountInput.value = sum ? sum.toFixed(2) : "";
        }
        recalcGlobalTotal();
    }

    categorySelect.addEventListener("change", syncCategory);
    signSelect.addEventListener("change", recalcGlobalTotal);
    amountInput.addEventListener("input", recalcGlobalTotal);
    row.querySelector(".detail-remove").addEventListener("click", () => { row.remove(); recalcGlobalTotal(); });
    row.querySelector(".add-item").addEventListener("click", () => addPurchaseItemRow(itemsContainer, {}, recalcAmount));

    catalogSelect.addEventListener("change", () => {
        const item = catalogItems.find(i => i.catalog_item_id === Number(catalogSelect.value));
        catalogSelect.value = "";
        if (!item) return;
        addPurchaseItemRow(itemsContainer, { catalog_item_id: item.catalog_item_id, name: item.name, unit: item.unit }, recalcAmount);
        itemsContainer.lastElementChild.querySelector(".item-unit-price").focus();
    });

    container.appendChild(row);

    syncCategory();
    // Existing items are shown without recomputing, so a stored amount is never silently changed
    (detail.purchase_items || []).forEach(item =>
        addPurchaseItemRow(itemsContainer, item, recalcAmount, { initial: true }));
    if (detail.amount !== undefined) {
        signSelect.value = detail.amount < 0 ? "-1" : "1";
        amountInput.value = Math.abs(detail.amount).toFixed(2);
    }
    recalcGlobalTotal();
}

// --- Movement list, view, edit, delete ---

function currentFilters() {
    const params = new URLSearchParams();
    [
        ["owner_id", "filter_owner_id"],
        ["account_id", "filter_account_id"],
        ["category_id", "filter_category_id"],
        ["period_id", "filter_period_id"],
        ["date_from", "filter_date_from"],
        ["date_to", "filter_date_to"],
    ].forEach(([param, id]) => {
        const value = document.getElementById(id).value;
        if (value) params.append(param, value);
    });
    if (document.getElementById("filter_needs_review").checked) params.append("needs_review", "true");
    return params;
}

// Past months fold under a "septiembre 2026" row; the current month (and any later date) stays open.
// Months the user opened stay open when the list reloads after a save.
const openMonths = new Set();

function monthLabel(month) {
    const label = new Date(`${month}-01T00:00:00`).toLocaleDateString("es-PE", { month: "long", year: "numeric" });
    return label.replace(" de ", " ");
}

function monthHeaderRow(month, movements) {
    const net = movements.reduce((sum, m) => sum + m.total_amount, 0);
    const open = openMonths.has(month);
    return `
        <tr class="month-row">
            <td colspan="5">
                <button type="button" class="month-toggle" data-action="month" data-month="${month}" aria-expanded="${open}">
                    <span class="month-caret" aria-hidden="true">${open ? "▾" : "▸"}</span>
                    <strong>${monthLabel(month)}</strong>
                    <span class="muted small">${movements.length} movimiento(s) · Neto <span class="${amountClass(net)}">${formatMoney(net)}</span></span>
                </button>
            </td>
        </tr>`;
}

function toggleMonth(button) {
    const month = button.dataset.month;
    const open = !openMonths.has(month);
    if (open) openMonths.add(month); else openMonths.delete(month);
    button.setAttribute("aria-expanded", String(open));
    button.querySelector(".month-caret").textContent = open ? "▾" : "▸";
    document.querySelectorAll(`#movements-body tr[data-month="${month}"]`).forEach(row => {
        if (row.classList.contains("detail-accordion-row")) {
            // Closing the month also closes the details opened inside it
            row.hidden = true;
            const detailButton = row.previousElementSibling.querySelector('[data-action="toggle"]');
            detailButton.textContent = "Ver";
            detailButton.setAttribute("aria-expanded", "false");
        } else {
            row.hidden = !open;
        }
    });
}

async function loadMovements() {
    const tbody = document.getElementById("movements-body");
    const movements = await withErrorToast(() => api(`/movements?${currentFilters()}`));
    if (!movements) {
        tbody.innerHTML = emptyRow(5, "No se pudieron cargar los movimientos");
        return;
    }

    const total = movements.reduce((sum, m) => sum + m.total_amount, 0);
    document.getElementById("movements-summary").innerHTML = movements.length
        ? `${movements.length} movimiento(s) · Neto <span class="${amountClass(total)}">${formatMoney(total)}</span>`
        : "";

    if (!movements.length) {
        tbody.innerHTML = emptyRow(5, "No hay movimientos para estos filtros");
        return;
    }

    const currentMonth = todayISO().slice(0, 7);
    const byMonth = new Map();
    movements.forEach(m => {
        const month = m.date.slice(0, 7);
        if (!byMonth.has(month)) byMonth.set(month, []);
        byMonth.get(month).push(m);
    });

    tbody.innerHTML = [...byMonth].map(([month, monthMovements]) => {
        const folds = month < currentMonth;
        const rows = monthMovements.map(m => movementRows(m, folds ? month : null, folds && !openMonths.has(month))).join("");
        return (folds ? monthHeaderRow(month, monthMovements) : "") + rows;
    }).join("");
}

// month: set on rows of a past month so they can be folded; hidden: whether they start folded
function movementRows(m, month, hidden) {
    const monthAttrs = month ? ` data-month="${month}"` : "";
    const chips = m.details.map(d =>
        `<span class="badge badge-${d.category_type}">${escapeHtml(d.category_name)}</span>`
    ).join("");
    return `
        <tr data-id="${m.movement_id}"${monthAttrs}${hidden ? " hidden" : ""}>
            <td class="nowrap">${formatDate(m.date)}</td>
            <td>
                ${escapeHtml(m.description) || '<span class="muted">Sin descripción</span>'}
                ${m.needs_review ? '<span class="badge badge-partially_paid">Por revisar</span>' : ""}
                <div class="muted small">${escapeHtml(accountLabel(m.account_id))}</div>
            </td>
            <td><div class="chips">${chips}</div></td>
            <td class="num ${amountClass(m.total_amount)}">${formatMoney(m.total_amount)}</td>
            <td>
                <div class="actions">
                    <button type="button" class="btn-sm" data-action="toggle" aria-expanded="false">Ver</button>
                    ${m.needs_review && isAdmin ? '<button type="button" class="btn-sm" data-action="reviewed">Revisado</button>' : ""}
                    ${m.generated_by ? `
                    <a class="btn btn-sm" href="${GENERATED_BY[m.generated_by][0]}" title="Generado automáticamente; se gestiona desde esa página">
                        ${GENERATED_BY[m.generated_by][1]}
                    </a>` : `
                    ${isAdmin ? '<button type="button" class="btn-sm" data-action="edit">Editar</button>' : ""}
                    ${isAdmin ? '<button type="button" class="btn-sm" data-action="duplicate" title="Copiar como nuevo movimiento con fecha de hoy">Duplicar</button>' : ""}
                    ${isAdmin ? '<button type="button" class="btn-sm btn-danger" data-action="delete">Eliminar</button>' : ""}`}
                </div>
            </td>
        </tr>
        <tr class="detail-accordion-row"${monthAttrs} hidden><td colspan="5"></td></tr>
    `;
}

async function toggleDetail(movementId, row, button) {
    const detailRow = row.nextElementSibling;
    if (!detailRow.hidden) {
        detailRow.hidden = true;
        button.textContent = "Ver";
        button.setAttribute("aria-expanded", "false");
        return;
    }

    const m = await withErrorToast(() => api(`/movements/${movementId}`));
    if (!m) return;

    let html = m.notes ? `<p><em>Notas: ${escapeHtml(m.notes)}</em></p>` : "";
    m.details.forEach(d => {
        html += `<h4><span>${escapeHtml(d.category_name)}${d.description ? ` <span class="muted small">— ${escapeHtml(d.description)}</span>` : ""}</span>
                 <span class="${amountClass(d.amount)}">${formatMoney(d.amount)}</span></h4>`;
        if (d.purchase_items.length > 0) {
            html += `<table><thead><tr><th>Producto</th><th class="num">Cant.</th><th>Unidad</th><th class="num">P. unit.</th><th class="num">Total</th></tr></thead><tbody>`;
            d.purchase_items.forEach(item => {
                html += `<tr><td>${escapeHtml(item.name)}</td><td class="num">${item.quantity}</td><td>${escapeHtml(item.unit)}</td>
                         <td class="num">${formatUnitPrice(item.unit_price)}</td><td class="num">${formatMoney(item.total)}</td></tr>`;
            });
            html += "</tbody></table>";
        }
    });

    detailRow.firstElementChild.innerHTML = html;
    detailRow.hidden = false;
    button.textContent = "Ocultar";
    button.setAttribute("aria-expanded", "true");
}

// --- Account and sub-account ---
// The movement's owner is its account's owner, so the form asks for the account and,
// when it has any, one of its sub-accounts

let accountsList = [];

function accountLabel(accountId) {
    const account = accountsList.find(a => a.account_id === accountId);
    return account ? accountPath(account, accountsList) : "";
}

function syncSubaccounts() {
    const select = document.getElementById("subaccount_id");
    const parentId = Number(document.getElementById("account_id").value);
    const children = accountsList.filter(a => a.parent_account_id === parentId);
    fillSelect(select, children, "account_id", "name", children.length ? "— La cuenta misma —" : "— Sin subcuentas —");
    select.disabled = !children.length;
}

function setAccount(accountId) {
    const account = accountsList.find(a => a.account_id === accountId);
    document.getElementById("account_id").value = account?.parent_account_id || accountId;
    syncSubaccounts();
    if (account?.parent_account_id) document.getElementById("subaccount_id").value = accountId;
}

function chosenAccountId() {
    return Number(document.getElementById("subaccount_id").value || document.getElementById("account_id").value);
}

document.getElementById("account_id").addEventListener("change", syncSubaccounts);

// Account and period of the last created movement are reused for the next one,
// so a batch of receipts doesn't need them picked again (kept per browser)
const LAST_SELECTION_KEY = "lastMovementSelection";
const REMEMBERED_FIELDS = ["account_id", "subaccount_id", "period_id"];

function rememberSelection() {
    const values = Object.fromEntries(REMEMBERED_FIELDS.map(id => [id, document.getElementById(id).value]));
    try { localStorage.setItem(LAST_SELECTION_KEY, JSON.stringify(values)); } catch { /* storage unavailable */ }
}

function restoreSelection() {
    let values = null;
    try { values = JSON.parse(localStorage.getItem(LAST_SELECTION_KEY)); } catch { /* storage unavailable */ }
    if (!values) return;
    REMEMBERED_FIELDS.forEach(id => {
        const select = document.getElementById(id);
        // Skip values whose account/period no longer exists
        if (id in values && [...select.options].some(o => o.value === values[id])) select.value = values[id];
        if (id === "account_id") syncSubaccounts();
    });
}

function resetMovementForm() {
    document.getElementById("movement-form").reset();
    document.getElementById("detail-rows").innerHTML = "";
    setDateValue("date", todayISO());
    restoreSelection();
    addDetailRow();
    setEditing(null);
}

function setEditing(movementId) {
    editingMovementId = movementId;
    const card = document.getElementById("movement-card");
    card.classList.toggle("editing", movementId !== null);
    document.getElementById("movement-form-title").textContent =
        movementId !== null ? "Editar movimiento" : "Nuevo movimiento";
    document.getElementById("editing-banner").textContent =
        movementId !== null ? `Estás editando el movimiento #${movementId}` : "";
    document.getElementById("submit-btn").textContent =
        movementId !== null ? "Guardar cambios" : "Guardar movimiento";
    document.getElementById("cancel-edit").hidden = movementId === null;
}

async function loadIntoForm(movementId, { asCopy = false } = {}) {
    const m = await withErrorToast(() => api(`/movements/${movementId}`));
    if (!m) return;

    setAccount(m.account_id);
    document.getElementById("period_id").value = m.period_id || "";
    setDateValue("date", asCopy ? todayISO() : m.date);
    document.getElementById("description").value = m.description || "";
    document.getElementById("notes").value = m.notes || "";

    document.getElementById("detail-rows").innerHTML = "";
    m.details.forEach(d => addDetailRow(d));
    recalcGlobalTotal();

    setEditing(asCopy ? null : movementId);
    document.getElementById("movement-card").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function deleteMovement(movementId) {
    if (!confirm("¿Seguro que quieres eliminar este movimiento?")) return;
    const ok = await withErrorToast(() => api(`/movements/${movementId}`, { method: "DELETE" }));
    if (!ok) return;
    toast("Movimiento eliminado");
    if (editingMovementId === movementId) resetMovementForm();
    loadMovements();
}

// --- Form submission (create / edit) ---

function buildPayload() {
    const errors = [];
    const detailRows = document.querySelectorAll("#detail-rows .detail-row");
    if (!detailRows.length) errors.push("Agrega al menos una categoría");

    const details = Array.from(detailRows).map((row, i) => {
        const purchaseItems = Array.from(row.querySelectorAll(".item-row"))
            .map(readPurchaseItem)
            .filter(item => item.name || !isNaN(item.total));
        purchaseItems.forEach(item => {
            if (!item.name) errors.push(`Categoría ${i + 1}: un producto no tiene nombre`);
            else if (isNaN(item.total) || item.total <= 0) errors.push(`Categoría ${i + 1}: "${item.name}" no tiene total`);
        });

        const amount = signedAmountOf(row);
        if (!amount) errors.push(`Categoría ${i + 1}: ingresa un monto`);

        return {
            category_id: Number(row.querySelector(".detail-category").value),
            description: row.querySelector(".detail-description").value.trim() || null,
            amount: Math.round(amount * 100) / 100,
            purchase_items: purchaseItems,
        };
    });

    const date = document.getElementById("date").value;
    if (!date) errors.push("Ingresa la fecha");

    const periodId = document.getElementById("period_id").value;
    return {
        errors,
        payload: {
            movement: {
                account_id: chosenAccountId(),
                period_id: periodId ? Number(periodId) : null,
                description: document.getElementById("description").value.trim() || null,
                notes: document.getElementById("notes").value.trim() || null,
                date,
            },
            detail: details,
        },
    };
}

async function handleSubmit(event) {
    event.preventDefault();
    const { errors, payload } = buildPayload();
    if (errors.length) {
        toast(errors.join("\n"), "error");
        return;
    }

    const isEdit = editingMovementId !== null;
    const submitBtn = document.getElementById("submit-btn");
    submitBtn.disabled = true;
    const ok = await withErrorToast(() => api(
        isEdit ? `/movements/${editingMovementId}` : "/movements",
        { method: isEdit ? "PUT" : "POST", body: payload }
    ));
    submitBtn.disabled = false;
    if (!ok) return;

    toast(isEdit ? "Movimiento actualizado" : "Movimiento guardado");
    if (!isEdit) rememberSelection();
    resetMovementForm();
    document.getElementById("description").focus();
    loadMovements();
}

// --- Event listeners ---

document.getElementById("movement-form").addEventListener("submit", handleSubmit);
document.getElementById("add-detail-row").addEventListener("click", () => addDetailRow());
document.getElementById("cancel-edit").addEventListener("click", resetMovementForm);
document.getElementById("filter-form").addEventListener("change", loadMovements);
document.getElementById("filter-form").addEventListener("submit", e => { e.preventDefault(); loadMovements(); });
document.getElementById("clear-filters").addEventListener("click", () => {
    document.getElementById("filter-form").reset();
    loadMovements();
});

async function markReviewed(movementId) {
    const ok = await withErrorToast(() => api(`/movements/${movementId}/reviewed`, { method: "POST" }));
    if (ok) { toast("Marcado como revisado"); loadMovements(); }
}

document.getElementById("movements-body").addEventListener("click", event => {
    const button = event.target.closest("button[data-action]");
    if (!button) {
        // A click anywhere else on a movement row opens or closes its detail, like "Ver"
        const row = event.target.closest("tr[data-id]");
        if (row && !event.target.closest("a")) {
            toggleDetail(Number(row.dataset.id), row, row.querySelector('[data-action="toggle"]'));
        }
        return;
    }
    if (button.dataset.action === "month") {
        toggleMonth(button);
        return;
    }
    const row = button.closest("tr");
    const movementId = Number(row.dataset.id);
    switch (button.dataset.action) {
        case "toggle": toggleDetail(movementId, row, button); break;
        case "edit": loadIntoForm(movementId); break;
        case "duplicate": loadIntoForm(movementId, { asCopy: true }); break;
        case "delete": deleteMovement(movementId); break;
        case "reviewed": markReviewed(movementId); break;
    }
});

// --- Startup ---

// Only admins record, edit, delete and mark as reviewed; limited users only look
let isAdmin = false;

async function init() {
    const data = await withErrorToast(() => Promise.all([
        api("/accounts"), api("/owners"), api("/periods"), api("/categories"), api("/catalog_item"), api("/me"),
    ]));
    if (!data) {
        document.getElementById("movements-body").innerHTML = emptyRow(5, "No se pudo conectar con el servidor");
        return;
    }
    const [accounts, owners, periods, categories, catalog, me] = data;
    isAdmin = me.role === "admin";
    document.getElementById("review-filter").hidden = !isAdmin;
    document.getElementById("movement-card").hidden = !isAdmin;
    categoriesList = categories;
    catalogItems = catalog;
    accountsList = accounts;

    fillSelect("account_id", accounts.filter(a => !a.parent_account_id), "account_id", a => accountPath(a, accounts));
    syncSubaccounts();
    // Sub-accounts are indented under their account; picking an account includes its sub-accounts
    fillSelect("filter_account_id", accountTree(accounts), "account_id",
        a => a.parent_account_id ? `\u00a0\u00a0\u00a0${a.name}` : accountPath(a, accounts), "Todas");
    fillSelect("period_id", periods, "period_id", "name", "— Sin período —");
    fillSelect("filter_owner_id", owners, "owner_id", "name", "Todos");
    fillCategorySelect("filter_category_id", categories, "Todas");
    fillSelect("filter_period_id", periods, "period_id", "name", "Todos");

    resetMovementForm();
    loadMovements();
}

init();
