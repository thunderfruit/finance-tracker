const FILTERS = [
    ["owner_id", "prod_owner_id"],
    ["period_id", "prod_period_id"],
    ["date_from", "prod_date_from"],
    ["date_to", "prod_date_to"],
];

let products = [];
let priceChart = null;

function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// "4 kg + 1 un": quantities only add up within the same unit
function formatQuantities(purchases) {
    const byUnit = new Map();
    purchases.forEach(p => byUnit.set(p.unit, (byUnit.get(p.unit) || 0) + p.quantity));
    return [...byUnit].map(([unit, qty]) => `${+qty.toFixed(3)} ${unit}`).join(" + ");
}

function sumBy(purchases, field) {
    const totals = new Map();
    purchases.forEach(p => {
        const key = p[field] || "Sin período";
        totals.set(key, (totals.get(key) || 0) + p.total);
    });
    return [...totals].sort((a, b) => b[1] - a[1])
        .map(([name, total]) => `${escapeHtml(name)} ${formatMoney(total)}`).join(" · ");
}

// Linked purchases group by catalog product; unlinked ones by their own name
function groupProducts(purchases) {
    const groups = new Map();
    purchases.forEach(p => {
        const key = p.catalog_item_id ? `c${p.catalog_item_id}` : `n${p.name}`;
        if (!groups.has(key)) groups.set(key, {
            key, name: p.product_name || p.name, linked: !!p.catalog_item_id, category: p.category_name, purchases: [],
        });
        groups.get(key).purchases.push(p);
    });
    return [...groups.values()].map(g => {
        const last = g.purchases[g.purchases.length - 1];  // purchases arrive sorted by date
        // Price range in the unit of the last purchase, so per kg and per unit are not mixed
        const prices = g.purchases.filter(p => p.unit === last.unit).map(p => p.unit_price);
        return {
            ...g,
            total: g.purchases.reduce((sum, p) => sum + p.total, 0),
            last,
            min: Math.min(...prices),
            max: Math.max(...prices),
        };
    }).sort((a, b) => b.total - a.total);
}

async function loadProducts() {
    const params = new URLSearchParams();
    FILTERS.forEach(([param, id]) => {
        const value = document.getElementById(id).value;
        if (value) params.append(param, value);
    });
    const purchases = await withErrorToast(() => api(`/purchases?${params}`));
    if (!purchases) {
        document.getElementById("products-body").innerHTML = emptyRow(8, "No se pudieron cargar las compras");
        return;
    }

    const withUnlinked = document.getElementById("prod_unlinked").checked;
    const unlinked = purchases.filter(p => !p.catalog_item_id);
    products = groupProducts(withUnlinked ? purchases : purchases.filter(p => p.catalog_item_id));

    const shown = products.flatMap(g => g.purchases);
    document.getElementById("prod-total").textContent = formatMoney(shown.reduce((sum, p) => sum + p.total, 0));
    document.getElementById("prod-count").textContent = products.length;
    document.getElementById("prod-purchases").textContent = shown.length;
    document.getElementById("prod-unlinked-note").textContent = !withUnlinked && unlinked.length
        ? `${unlinked.length} compras sin enlazar no incluidas (${formatMoney(unlinked.reduce((sum, p) => sum + p.total, 0))})`
        : "";

    document.getElementById("products-body").innerHTML = products.length
        ? products.map(g => `
            <tr data-key="${escapeHtml(g.key)}">
                <td>${escapeHtml(g.name)}${g.linked ? "" : ' <span class="muted small">(sin enlazar)</span>'}</td>
                <td class="muted">${escapeHtml(g.category)}</td>
                <td class="num">${g.purchases.length}</td>
                <td class="num nowrap">${formatQuantities(g.purchases)}</td>
                <td class="num">${formatMoney(g.total)}</td>
                <td class="num">${formatUnitPrice(g.last.unit_price)} <span class="muted small">/${escapeHtml(g.last.unit)}</span></td>
                <td class="num nowrap">${g.min === g.max ? "—" : `${formatUnitPrice(g.min)} – ${formatUnitPrice(g.max)}`}</td>
                <td><button type="button" class="btn-sm" data-action="toggle" aria-expanded="false">Ver</button></td>
            </tr>
            <tr class="detail-accordion-row" hidden><td colspan="8"></td></tr>`).join("")
        : emptyRow(8, "No hay compras para estos filtros");
}

function renderPriceChart(canvas, purchases) {
    if (priceChart) priceChart.destroy();
    // One line per unit, so prices per kg and per unit are not mixed
    const units = [...new Set(purchases.map(p => p.unit))];
    const colors = [cssVar("--series-income"), cssVar("--series-expense"), cssVar("--series-net")];
    const grid = cssVar("--grid"), muted = cssVar("--muted"), text = cssVar("--text-2");
    priceChart = new Chart(canvas, {
        type: "line",
        data: {
            labels: purchases.map(p => formatDate(p.date)),
            datasets: units.map((unit, i) => ({
                label: `Precio por ${unit}`,
                data: purchases.map(p => p.unit === unit ? p.unit_price : null),
                borderColor: colors[i % colors.length],
                backgroundColor: colors[i % colors.length],
                spanGaps: true,
                tension: 0.2,
            })),
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: units.length > 1, labels: { color: text, boxWidth: 12, boxHeight: 12 } },
                tooltip: { callbacks: { label: ctx => `${ctx.dataset.label}: ${formatUnitPrice(ctx.parsed.y)}` } },
            },
            scales: {
                x: { grid: { display: false }, ticks: { color: text, maxRotation: 0, autoSkip: true } },
                y: { grid: { color: grid }, border: { display: false }, ticks: { color: muted, callback: v => formatUnitPrice(v) } },
            },
        },
    });
}

function toggleProduct(row, button) {
    const detailRow = row.nextElementSibling;
    const wasOpen = !detailRow.hidden;
    // Only one open at a time, since they share the chart
    document.querySelectorAll("#products-body .detail-accordion-row").forEach(r => { r.hidden = true; });
    document.querySelectorAll('#products-body [data-action="toggle"]').forEach(b => {
        b.textContent = "Ver";
        b.setAttribute("aria-expanded", "false");
    });
    if (wasOpen) return;

    const g = products.find(p => p.key === row.dataset.key);
    const showChart = g.purchases.length > 1;
    detailRow.firstElementChild.innerHTML = `
        ${showChart ? '<h4>Evolución del precio unitario</h4><div class="chart-box"><canvas aria-label="Precio unitario por fecha" role="img"></canvas></div>' : ""}
        <p class="small"><strong>Por propietario:</strong> ${sumBy(g.purchases, "owner_name")}</p>
        <p class="small"><strong>Por período:</strong> ${sumBy(g.purchases, "period_name")}</p>
        <table>
            <thead><tr><th>Fecha</th><th>Artículo</th><th>Propietario</th><th class="num">Cant.</th><th>Unidad</th><th class="num">P. unit.</th><th class="num">Total</th></tr></thead>
            <tbody>${[...g.purchases].reverse().map(p => `
                <tr>
                    <td class="nowrap">${formatDate(p.date)}</td>
                    <td>${escapeHtml(p.name)}</td>
                    <td>${escapeHtml(p.owner_name)}</td>
                    <td class="num">${+p.quantity.toFixed(3)}</td>
                    <td>${escapeHtml(p.unit)}</td>
                    <td class="num">${formatUnitPrice(p.unit_price)}</td>
                    <td class="num">${formatMoney(p.total)}</td>
                </tr>`).join("")}
            </tbody>
        </table>`;
    detailRow.hidden = false;
    button.textContent = "Ocultar";
    button.setAttribute("aria-expanded", "true");
    if (showChart) renderPriceChart(detailRow.querySelector("canvas"), g.purchases);
}

document.getElementById("product-filters").addEventListener("change", loadProducts);
document.getElementById("products-body").addEventListener("click", event => {
    const button = event.target.closest('button[data-action="toggle"]');
    if (button) toggleProduct(button.closest("tr"), button);
});

async function init() {
    const data = await withErrorToast(() => Promise.all([api("/owners"), api("/periods")]));
    if (data) {
        fillSelect("prod_owner_id", data[0], "owner_id", "name", "Todos");
        fillSelect("prod_period_id", data[1], "period_id", "name", "Todos");
    }
    loadProducts();
}

init();
