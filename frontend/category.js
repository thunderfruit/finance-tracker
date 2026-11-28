// Categories are listed as a tree: each one with its sub-categories indented under it
let allCategories = [];

// A sub-category goes inside a top-level category of the same type
function syncParentOptions(editing = null) {
    const type = document.getElementById("cat_type").value;
    const parents = allCategories.filter(c => c.type === type && !c.parent_category_id
        && c.category_id !== editing?.category_id);
    fillSelect("cat_parent_id", parents, "category_id", "name", "— Ninguna (categoría propia) —");
}

document.getElementById("cat_type").addEventListener("change", () => syncParentOptions());

setupCrudPage({
    resource: "/categories",
    load: async () => {
        allCategories = await api("/categories");
        syncParentOptions();
        return ["expense", "income", "transfer"].flatMap(t => categoryTree(allCategories.filter(c => c.type === t)));
    },
    idField: "category_id",
    label: "categoría",
    columns: 4,
    readForm: () => ({
        name: document.getElementById("cat_name").value.trim(),
        type: document.getElementById("cat_type").value,
        parent_category_id: Number(document.getElementById("cat_parent_id").value) || null,
        description: document.getElementById("cat_description").value.trim() || null,
    }),
    fillForm: c => {
        document.getElementById("cat_name").value = c.name;
        document.getElementById("cat_type").value = c.type;
        syncParentOptions(c);
        document.getElementById("cat_parent_id").value = c.parent_category_id || "";
        document.getElementById("cat_description").value = c.description || "";
    },
    renderRow: c => `
        <td${c.parent_category_id ? ' class="nested"' : ""}>${escapeHtml(c.name)}</td>
        <td><span class="badge badge-${c.type}">${TYPE_LABELS[c.type]}</span></td>
        <td class="muted">${escapeHtml(c.description)}</td>
    `,
});
