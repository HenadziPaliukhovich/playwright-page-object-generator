import { parse, type DefaultTreeAdapterTypes } from 'parse5';

export type Node = DefaultTreeAdapterTypes.Node;
export type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

// Node between an element and the content of its open shadow root. It is the first child of the element.
const SHADOW_ROOT = '#shadow-root';

/** Parses HTML. The content of declarative shadow roots becomes part of the tree, because locators find it as well. */
export function parseHtml(html: string): DefaultTreeAdapterTypes.Document {
  const document = parse(html);
  attachShadowRoots(document);
  return document;
}

function attachShadowRoots(root: Node): void {
  for (const node of [...walk(root)]) {
    if (!isElement(node) || node.tagName !== 'template' || getAttr(node, 'shadowrootmode') !== 'open') continue;
    const { content } = node as DefaultTreeAdapterTypes.Template;
    const host = node.parentNode!;
    const shadowRoot = { nodeName: SHADOW_ROOT, childNodes: content.childNodes, parentNode: host } as unknown as Element;
    content.childNodes.forEach((child) => (child.parentNode = shadowRoot));
    host.childNodes = [shadowRoot, ...host.childNodes.filter((child) => child !== node)];
    attachShadowRoots(shadowRoot);
  }
}

const childNodes = (node: Node): Node[] => ('childNodes' in node ? node.childNodes : []);

// Yields the nodes in document order, without recursion so that deep markup is safe
export function* walk(root: Node, skipContent?: (node: Node) => boolean, childrenOf = childNodes): Generator<Node> {
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    yield node;
    if (node !== root && skipContent?.(node)) continue;
    const children = childrenOf(node);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
}

/** Yields all nodes of a tree that was parsed without shadow roots, including the content of templates. */
export function* walkWithTemplates(root: Node): Generator<Node> {
  yield* walk(root, undefined, (node) =>
    node.nodeName === 'template' ? childNodes((node as DefaultTreeAdapterTypes.Template).content) : childNodes(node)
  );
}

/** Children as the browser displays them: the shadow root instead of the content, and assigned nodes in slots. */
export function displayedChildren(node: Node): Node[] {
  const children = childNodes(node);
  if (children[0]?.nodeName === SHADOW_ROOT) return childNodes(children[0]);
  if (node.nodeName !== 'slot') return children;
  const host = shadowRootOf(node)?.parentNode;
  if (!host) return children;
  const name = getAttr(node as Element, 'name') ?? '';
  const assigned = childNodes(host).filter((child) =>
    isElement(child) ? (getAttr(child, 'slot') ?? '') === name : child.nodeName === '#text' && name === ''
  );
  return assigned.length > 0 ? assigned : children;
}

/** The shadow root around a node, or undefined if it is not in one. */
export function shadowRootOf(node: Node): Element | undefined {
  let root: Node | null | undefined = node;
  while (root && root.nodeName !== SHADOW_ROOT) root = 'parentNode' in root ? root.parentNode : null;
  return root as Element | undefined;
}

/** The element around a node, which is the host for the content of a shadow root. */
export function parentElement(node: Node): Element | undefined {
  let parent = ('parentNode' in node ? node.parentNode : null) as ParentNode | null;
  if (parent?.nodeName === SHADOW_ROOT) parent = (parent as unknown as Element).parentNode;
  return parent && isElement(parent) ? parent : undefined;
}

export function* ancestors(el: Node): Generator<Element> {
  for (let node = parentElement(el); node; node = parentElement(node)) yield node;
}

export function isElement(node: Node): node is Element {
  return 'tagName' in node;
}

export function getAttr(el: Element, name: string): string | undefined {
  return el.attrs.find((attr) => attr.name === name)?.value;
}

export function getText(node: Node, skipContent?: (node: Node) => boolean): string {
  let text = '';
  for (const child of walk(node, skipContent)) {
    if (child.nodeName === '#text') {
      text += (child as DefaultTreeAdapterTypes.TextNode).value;
    }
  }
  return text.replace(/\s+/g, ' ').trim();
}
