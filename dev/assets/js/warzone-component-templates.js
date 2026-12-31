// The operational page includes these inert templates at build time.
function componentTemplate(id) {
    const content = document.getElementById(id)?.content;
    if (!content?.firstElementChild) throw new Error(`Missing StratOps component template: ${id}`);
    return content;
}

export function cloneComponentTemplate(id) {
    return componentTemplate(id).firstElementChild.cloneNode(true);
}

export function cloneComponentFragment(id) {
    return componentTemplate(id).cloneNode(true);
}

export function componentField(root, name) {
    return root.querySelector(`[data-field="${name}"]`);
}
