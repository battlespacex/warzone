import { cloneComponentTemplate } from "./warzone-component-templates.js";

export function cloneNoticeTemplate(name) {
    return cloneComponentTemplate("tpl-wz-notice-" + name);
}

export const noticeField = (root, name) => root.querySelector(`[data-field="${name}"]`);
export const noticeAction = (root, name) => root.querySelector(`[data-action="${name}"]`);

// Keep intentional icon/decorative elements, including empty spans, intact.
export function setNoticeButtonLabel(button, label) {
    const nodes = Array.from(button.childNodes).filter(node => node.nodeType === 3);
    const text = nodes.find(node => node.nodeValue.trim()) || nodes[0];
    if (text) text.nodeValue = String(label ?? '');
    else button.append(button.ownerDocument.createTextNode(String(label ?? '')));
}
