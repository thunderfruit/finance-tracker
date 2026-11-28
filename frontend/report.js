const FILTERS = [
    ["owner_id", "rep_owner_id"],
    ["account_id", "rep_account_id"],
    ["category_id", "rep_category_id"],
    ["period_id", "rep_period_id"],
    ["date_from", "rep_date_from"],
    ["date_to", "rep_date_to"],
];

function describeFilters() {
    const parts = [];
    FILTERS.forEach(([, id]) => {
        const el = document.getElementById(id);
        if (!el.value) return;
        const label = el.closest("label").firstChild.textContent.trim();
        const value = el.tagName === "SELECT" ? el.selectedOptions[0].textContent.trim() : formatDate(el.value);
        parts.push(`${label}: ${value}`);
    });
    return parts.length ? parts.join(" · ") : "Todos los movimientos";
}

async function generateReport() {
    const params = new URLSearchParams();
    FILTERS.forEach(([param, id]) => {
        const value = document.getElementById(id).value;
        if (value) params.append(param, value);
    });

    const movements = await withErrorToast(() => api(`/movements?${params}`));
    if (!movements) return;

    document.getElementById("report-subtitle").textContent =
        `${describeFilters()} · Generado el ${formatDate(todayISO())}`;

    let income = 0, expense = 0, grandTotal = 0;
    const byCategory = new Map();
    const rows = [];

    movements.forEach(m => {
        m.details.forEach((d, i) => {
            grandTotal += d.amount;
            if (d.category_type === "income") income += d.amount;
            if (d.category_type === "expense") expense += d.amount;

            const entry = byCategory.get(d.category_name) || { type: d.category_type, count: 0, total: 0 };
            entry.count += 1;
            entry.total += d.amount;
            byCategory.set(d.category_name, entry);

            // Movement-level fields only on its first row; following rows show just the detail note
            const description = [i === 0 ? m.description : null, d.description].filter(Boolean).map(escapeHtml).join(" — ");
            const items = d.purchase_items;
            rows.push(`
                <tr>
                    <td class="nowrap">${i === 0 ? formatDate(m.date) : ""}</td>
                    <td>${description || (i === 0 ? '<span class="muted">Sin descripción</span>' : "")}
                        ${items.length ? `<button type="button" class="btn-sm no-print" data-action="toggle-items" aria-expanded="false">Ver compras (${items.length})</button>` : ""}</td>
                    <td>${i === 0 ? escapeHtml(accountLabels.get(m.account_id) || m.owner_name) : ""}</td>
                    <td>${escapeHtml(d.category_name)}</td>
                    <td class="num ${amountClass(d.amount)}">${formatMoney(d.amount)}</td>
                </tr>
            `);
            if (items.length) rows.push(`
                <tr class="detail-accordion-row" hidden><td colspan="5">
                    <table>
                        <thead><tr><th>Artículo</th><th class="num">Cant.</th><th>Unidad</th><th class="num">P. unit.</th><th class="num">Total</th></tr></thead>
                        <tbody>${items.map(item => `
                            <tr><td>${escapeHtml(item.name)}</td><td class="num">${+item.quantity.toFixed(3)}</td><td>${escapeHtml(item.unit)}</td>
                                <td class="num">${formatUnitPrice(item.unit_price)}</td><td class="num">${formatMoney(item.total)}</td></tr>`).join("")}
                        </tbody>
                    </table>
                </td></tr>
            `);
        });
    });

    document.getElementById("report-content").innerHTML =
        rows.join("") || emptyRow(5, "No hay movimientos para estos filtros");

    const categoryRows = [...byCategory.entries()]
        .sort((a, b) => Math.abs(b[1].total) - Math.abs(a[1].total))
        .map(([name, e]) => `
            <tr>
                <td>${escapeHtml(name)}</td>
                <td><span class="badge badge-${e.type}">${TYPE_LABELS[e.type]}</span></td>
                <td class="num">${e.count}</td>
                <td class="num ${amountClass(e.total)}">${formatMoney(e.total)}</td>
            </tr>
        `);
    document.getElementById("report-categories").innerHTML =
        categoryRows.join("") || emptyRow(4, "Sin datos");

    document.getElementById("rep-income").textContent = formatMoney(income);
    document.getElementById("rep-expense").textContent = formatMoney(Math.abs(expense));
    const net = income + expense;
    const netEl = document.getElementById("rep-net");
    netEl.textContent = formatMoney(net);
    netEl.className = `kpi-value ${amountClass(net)}`;

    const totalEl = document.getElementById("report-grand-total");
    totalEl.textContent = formatMoney(grandTotal);
    totalEl.className = `num ${amountClass(grandTotal)}`;
}

function setItemsOpen(button, open) {
    button.closest("tr").nextElementSibling.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    button.textContent = button.textContent.replace(open ? "Ver" : "Ocultar", open ? "Ocultar" : "Ver");
}

document.getElementById("report-content").addEventListener("click", event => {
    const button = event.target.closest('button[data-action="toggle-items"]');
    if (button) setItemsOpen(button, button.getAttribute("aria-expanded") !== "true");
});

// Opens all when any is closed, otherwise closes all
document.getElementById("toggle-all-items").addEventListener("click", () => {
    const buttons = [...document.querySelectorAll('#report-content button[data-action="toggle-items"]')];
    const open = buttons.some(b => b.getAttribute("aria-expanded") !== "true");
    buttons.forEach(b => setItemsOpen(b, open));
});

document.getElementById("generate-report").addEventListener("click", generateReport);
document.getElementById("report-filters").addEventListener("change", generateReport);
document.getElementById("report-filters").addEventListener("submit", e => { e.preventDefault(); generateReport(); });

// "owner / account / sub-account" for each account, shown in the movement rows
let accountLabels = new Map();

async function init() {
    const data = await withErrorToast(() => Promise.all([api("/owners"), api("/categories"), api("/periods"), api("/accounts")]));
    if (data) {
        const accounts = data[3];
        accountLabels = new Map(accounts.map(a => [a.account_id, accountPath(a, accounts)]));
        fillSelect("rep_owner_id", data[0], "owner_id", "name", "Todos");
        fillSelect("rep_account_id", accountTree(accounts), "account_id",
            a => a.parent_account_id ? `\u00a0\u00a0\u00a0${a.name}` : accountPath(a, accounts), "Todas");
        fillCategorySelect("rep_category_id", data[1], "Todas");
        fillSelect("rep_period_id", data[2], "period_id", "name", "Todos");
    }
    generateReport();
}

init();
