let catalogItems = [];
let purchaseNames = [];
const selectedNames = new Set();

function catalogOptions(selectedId) {
    return `<option value="">Sin enlazar</option>` + catalogItems.map(item =>
        `<option value="${item.catalog_item_id}"${item.catalog_item_id === selectedId ? " selected" : ""}>${escapeHtml(item.name)} (${escapeHtml(item.unit)})</option>`
    ).join("");
}

function renderNames() {
    // Names are stored without accents, so the search ignores them too
    const search = document.getElementById("names-search").value.trim().toLowerCase()
        .replace(/[áéíóúü]/g, c => "aeiouu"["áéíóúü".indexOf(c)]);
    const onlyUnlinked = document.getElementById("names-unlinked").checked;
    const visible = purchaseNames.filter(n =>
        (!onlyUnlinked || !n.catalog_item_id || n.mixed_links) && n.name.includes(search));

    document.getElementById("names-body").innerHTML = visible.length
        ? visible.map(n => `
            <tr data-name="${escapeHtml(n.name)}">
                <td><input type="checkbox" class="name-check" aria-label="Seleccionar"${selectedNames.has(n.name) ? " checked" : ""}></td>
                <td>${escapeHtml(n.name)}<div class="muted small">${escapeHtml(n.unit)} · última ${formatDate(n.last_date)}</div></td>
                <td class="num">${n.count}</td>
                <td class="num">${formatMoney(n.total)}</td>
                <td>
                    <select class="link-select" aria-label="Producto del catálogo">${catalogOptions(n.catalog_item_id)}</select>
                    ${n.mixed_links ? `<div class="muted small">Algunas compras tienen otro enlace</div>` : ""}
                </td>
            </tr>`).join("")
        : emptyRow(5, purchaseNames.length ? "No hay artículos con ese filtro" : "Aún no hay artículos comprados");

    const selectAll = document.getElementById("names-select-all");
    selectAll.checked = visible.length > 0 && visible.every(n => selectedNames.has(n.name));
    renderLinkBar();
}

function renderLinkBar() {
    document.getElementById("link-bar").hidden = selectedNames.size === 0;
    document.getElementById("link-count").textContent =
        selectedNames.size === 1 ? "1 seleccionado" : `${selectedNames.size} seleccionados`;
}

async function loadNames() {
    const data = await withErrorToast(() => api("/purchase_items/names"));
    if (!data) {
        document.getElementById("names-body").innerHTML = emptyRow(5, "No se pudieron cargar los artículos");
        return;
    }
    purchaseNames = data;
    // Drop selections whose name no longer exists
    [...selectedNames].forEach(name => { if (!data.some(n => n.name === name)) selectedNames.delete(name); });
    renderNames();
}

async function linkNames(names, catalogItemId) {
    const result = await withErrorToast(() => api("/purchase_items/link", {
        method: "PUT", body: { names, catalog_item_id: catalogItemId },
    }));
    if (!result) return false;
    toast(catalogItemId ? `${result.updated} compras enlazadas` : `${result.updated} compras desenlazadas`);
    return true;
}

async function init() {
    const categories = await withErrorToast(() => api("/categories"));
    if (categories) fillCategorySelect("catalog_category_id", categories);

    const crud = setupCrudPage({
        resource: "/catalog_item",
        idField: "catalog_item_id",
        label: "producto",
        columns: 5,
        readForm: () => ({
            category_id: Number(document.getElementById("catalog_category_id").value),
            name: document.getElementById("catalog_name").value.trim(),
            unit: document.getElementById("catalog_unit").value.trim(),
        }),
        fillForm: item => {
            document.getElementById("catalog_category_id").value = item.category_id;
            document.getElementById("catalog_name").value = item.name;
            document.getElementById("catalog_unit").value = item.unit;
        },
        renderRow: item => `
            <td>${escapeHtml(item.name)}</td>
            <td>${escapeHtml(item.unit)}</td>
            <td class="muted">${escapeHtml(item.category_name)}</td>
            <td class="num">${item.purchase_count}</td>
        `,
        // Catalog changes (new product, deletion) affect the link options and links
        afterLoad: items => {
            catalogItems = items;
            document.getElementById("link-target").innerHTML = catalogOptions(null).replace("Sin enlazar", "Elegir producto…");
            loadNames();
        },
    });

    function afterLinking() {
        selectedNames.clear();
        crud.reload();  // refreshes purchase counts, then the names via afterLoad
    }

    document.getElementById("names-search").addEventListener("input", renderNames);
    document.getElementById("names-unlinked").addEventListener("change", renderNames);

    document.getElementById("names-select-all").addEventListener("change", event => {
        document.querySelectorAll("#names-body tr[data-name]").forEach(row => {
            if (event.target.checked) selectedNames.add(row.dataset.name);
            else selectedNames.delete(row.dataset.name);
        });
        renderNames();
    });

    const body = document.getElementById("names-body");
    body.addEventListener("change", async event => {
        const row = event.target.closest("tr[data-name]");
        if (!row) return;
        const name = row.dataset.name;
        if (event.target.classList.contains("name-check")) {
            if (event.target.checked) selectedNames.add(name);
            else selectedNames.delete(name);
            renderNames();
        } else if (event.target.classList.contains("link-select")) {
            const value = event.target.value;
            if (await linkNames([name], value ? Number(value) : null)) crud.reload();
            else loadNames();
        }
    });

    document.getElementById("link-selected").addEventListener("click", async () => {
        const target = document.getElementById("link-target").value;
        if (!target) {
            toast("Elige el producto del catálogo", "error");
            return;
        }
        if (await linkNames([...selectedNames], Number(target))) afterLinking();
    });

    // New catalog product from the selection, using the most bought name as default
    document.getElementById("create-from-selected").addEventListener("click", async () => {
        const selected = purchaseNames.filter(n => selectedNames.has(n.name)).sort((a, b) => b.count - a.count);
        if (!selected.length) return;
        const name = prompt("Nombre del producto en el catálogo", selected[0].name);
        if (!name || !name.trim()) return;
        const created = await withErrorToast(() => api("/catalog_item", {
            method: "POST",
            body: { name: name.trim(), unit: selected[0].unit, category_id: selected[0].category_id },
        }));
        if (!created) return;
        if (await linkNames(selected.map(n => n.name), created.catalog_item_id)) afterLinking();
        else crud.reload();
    });

    document.getElementById("clear-selected").addEventListener("click", () => {
        selectedNames.clear();
        renderNames();
    });
}

init();
