const charts = {};
let lastData = null;

function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function chartTheme() {
    return {
        income: cssVar("--series-income"),
        expense: cssVar("--series-expense"),
        net: cssVar("--series-net"),
        grid: cssVar("--grid"),
        text: cssVar("--text-2"),
        muted: cssVar("--muted"),
        surface: cssVar("--surface"),
    };
}

const compactMoney = new Intl.NumberFormat("es-PE", {
    style: "currency", currency: "PEN", notation: "compact", maximumFractionDigits: 1,
});

function formatMonth(yyyyMm) {
    const [y, m] = yyyyMm.split("-").map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString("es-PE", { month: "short", year: "2-digit" });
}

// --- Filters ---

function filterParams() {
    const params = new URLSearchParams();
    [
        ["date_from", "dash_date_from"],
        ["date_to", "dash_date_to"],
        ["owner_id", "dash_owner_id"],
        ["account_id", "dash_account_id"],
        ["period_id", "dash_period_id"],
    ].forEach(([param, id]) => {
        const value = document.getElementById(id).value;
        if (value) params.append(param, value);
    });
    return params;
}

function applyPreset(preset) {
    const today = todayISO();
    const [y, m] = today.split("-").map(Number);
    const pad = n => String(n).padStart(2, "0");
    const ranges = {
        all: ["", ""],
        month: [`${y}-${pad(m)}-01`, today],
        last3: [(() => { const d = new Date(y, m - 3, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`; })(), today],
        year: [`${y}-01-01`, today],
    };
    if (!ranges[preset]) return;
    setDateValue("dash_date_from", ranges[preset][0]);
    setDateValue("dash_date_to", ranges[preset][1]);
}

// --- Rendering ---

function baseOptions(theme, { horizontal = false, legend = false } = {}) {
    const valueAxis = {
        grid: { color: theme.grid },
        border: { display: false },
        ticks: { color: theme.muted, maxTicksLimit: 6, maxRotation: 0, callback: v => compactMoney.format(v) },
    };
    const categoryAxis = {
        grid: { display: false },
        border: { color: theme.grid },
        ticks: { color: theme.text },
    };
    return {
        responsive: true,
        maintainAspectRatio: false,
        indexAxis: horizontal ? "y" : "x",
        interaction: { mode: "index", intersect: false },
        plugins: {
            legend: {
                display: legend,
                position: "top",
                align: "end",
                labels: { color: theme.text, boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 2 },
            },
            tooltip: {
                callbacks: {
                    label: ctx => `${ctx.dataset.label ? ctx.dataset.label + ": " : ""}${formatMoney(horizontal ? ctx.parsed.x : ctx.parsed.y)}`,
                },
            },
        },
        scales: horizontal ? { x: valueAxis, y: categoryAxis } : { x: categoryAxis, y: valueAxis },
    };
}

const barStyle = { borderRadius: 4, borderSkipped: "start", maxBarThickness: 32, categoryPercentage: 0.7, barPercentage: 0.9 };

function renderChart(id, config, isEmpty) {
    if (charts[id]) charts[id].destroy();
    const canvas = document.getElementById(id);
    const box = canvas.parentElement;
    box.querySelector(".chart-empty")?.remove();
    canvas.hidden = isEmpty;
    if (isEmpty) {
        box.insertAdjacentHTML("beforeend", '<div class="chart-empty">Sin datos para este rango</div>');
        return;
    }
    charts[id] = new Chart(canvas, config);
}

function renderAll() {
    if (!lastData) return;
    const { totals, balance, monthly, yearly, expenseByCategory, incomeByCategory, byOwner } = lastData;
    const theme = chartTheme();

    // KPIs
    document.getElementById("kpi-income").textContent = formatMoney(totals.income);
    document.getElementById("kpi-expense").textContent = formatMoney(Math.abs(totals.expense));
    const netEl = document.getElementById("kpi-net");
    netEl.textContent = formatMoney(totals.net);
    netEl.className = `kpi-value ${amountClass(totals.net)}`;
    document.getElementById("kpi-savings").textContent = totals.income > 0
        ? `Tasa de ahorro: ${((totals.net / totals.income) * 100).toFixed(1)}%`
        : `${totals.movement_count} movimiento(s)`;
    const balanceEl = document.getElementById("kpi-balance");
    balanceEl.textContent = formatMoney(balance.balance);
    balanceEl.className = `kpi-value ${amountClass(balance.balance)}`;

    // Monthly income vs expense (+ net line, same unit and axis)
    renderChart("monthly-chart", {
        type: "bar",
        data: {
            labels: monthly.map(d => formatMonth(d.month)),
            datasets: [
                { label: "Ingresos", data: monthly.map(d => d.income), backgroundColor: theme.income, ...barStyle, order: 2 },
                { label: "Gastos", data: monthly.map(d => Math.abs(d.expense)), backgroundColor: theme.expense, ...barStyle, order: 2 },
                {
                    label: "Neto", type: "line", data: monthly.map(d => d.net), order: 1,
                    borderColor: theme.net, backgroundColor: theme.net, borderWidth: 2,
                    pointRadius: 4, pointHoverRadius: 6, pointBorderColor: theme.surface, pointBorderWidth: 2,
                },
            ],
        },
        options: baseOptions(theme, { legend: true }),
    }, monthly.length === 0);

    // Category breakdowns: one hue each, sorted by magnitude
    renderChart("expense-category-chart", {
        type: "bar",
        data: {
            labels: expenseByCategory.map(d => d.label),
            datasets: [{ label: "Gasto", data: expenseByCategory.map(d => Math.abs(d.total)), backgroundColor: theme.expense, ...barStyle }],
        },
        options: baseOptions(theme, { horizontal: true }),
    }, expenseByCategory.length === 0);

    renderChart("income-category-chart", {
        type: "bar",
        data: {
            labels: incomeByCategory.map(d => d.label),
            datasets: [{ label: "Ingreso", data: incomeByCategory.map(d => d.total), backgroundColor: theme.income, ...barStyle }],
        },
        options: baseOptions(theme, { horizontal: true }),
    }, incomeByCategory.length === 0);

    // Owner net can be negative: polarity encoded by color (income hue = positive, expense hue = negative)
    renderChart("owner-chart", {
        type: "bar",
        data: {
            labels: byOwner.map(d => d.label),
            datasets: [{
                label: "Neto",
                data: byOwner.map(d => d.total),
                backgroundColor: byOwner.map(d => d.total >= 0 ? theme.income : theme.expense),
                ...barStyle,
            }],
        },
        options: baseOptions(theme, { horizontal: true }),
    }, byOwner.length === 0);

    renderChart("yearly-chart", {
        type: "bar",
        data: {
            labels: yearly.map(d => d.year),
            datasets: [
                { label: "Ingresos", data: yearly.map(d => d.income), backgroundColor: theme.income, ...barStyle },
                { label: "Gastos", data: yearly.map(d => Math.abs(d.expense)), backgroundColor: theme.expense, ...barStyle },
            ],
        },
        options: baseOptions(theme, { legend: true }),
    }, yearly.length === 0);
}

async function loadDashboard() {
    const params = filterParams();
    const q = params.toString();
    const summary = extra => `/dashboard/summary?${new URLSearchParams([...params, ...Object.entries(extra)])}`;

    const results = await withErrorToast(() => Promise.all([
        api(`/dashboard/totals?${q}`),
        api("/dashboard/balance"),
        api(`/dashboard/monthly?${q}`),
        api(`/dashboard/yearly?${q}`),
        api(summary({ group_by: "category", category_type: "expense" })),
        api(summary({ group_by: "category", category_type: "income" })),
        api(summary({ group_by: "owner" })),
    ]));
    if (!results) return;

    const [totals, balance, monthly, yearly, expenseByCategory, incomeByCategory, byOwner] = results;
    lastData = { totals, balance, monthly, yearly, expenseByCategory, incomeByCategory, byOwner };
    renderAll();
}

// --- Events & startup ---

const filtersForm = document.getElementById("dashboard-filters");
filtersForm.addEventListener("change", event => {
    if (event.target.id === "dash_preset") applyPreset(event.target.value);
    else if (["dash_date_from", "dash_date_to"].includes(event.target.id)) document.getElementById("dash_preset").value = "custom";
    loadDashboard();
});
filtersForm.addEventListener("submit", e => e.preventDefault());


async function init() {
    if (typeof Chart === "undefined") {
        toast("No se pudo cargar Chart.js (¿sin conexión a internet?)", "error");
        return;
    }
    Chart.defaults.font.family = cssVar("--font");

    const lists = await withErrorToast(() => Promise.all([api("/owners"), api("/periods"), api("/accounts")]));
    if (lists) {
        const accounts = lists[2];
        fillSelect("dash_owner_id", lists[0], "owner_id", "name", "Todos");
        fillSelect("dash_account_id", accountTree(accounts), "account_id",
            a => a.parent_account_id ? `\u00a0\u00a0\u00a0${a.name}` : accountPath(a, accounts), "Todas");
        fillSelect("dash_period_id", lists[1], "period_id", "name", "Todos");
    }
    loadDashboard();
}

init();
