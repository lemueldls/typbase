export interface DocsHeading {
  id: string;
  text: string;
  level: number;
}

export interface DocsOutlineNode extends DocsHeading {
  children: DocsOutlineNode[];
}

/** Build a nested outline from the flat heading list a rendered doc produces. */
export function buildDocsOutline(headings: readonly DocsHeading[]): DocsOutlineNode[] {
  const roots: DocsOutlineNode[] = [];
  const stack: DocsOutlineNode[] = [];

  for (const heading of headings) {
    const node: DocsOutlineNode = { ...heading, children: [] };
    while (stack.length > 0 && stack[stack.length - 1]!.level >= heading.level) {
      stack.pop();
    }

    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else roots.push(node);
    stack.push(node);
  }

  return roots;
}
