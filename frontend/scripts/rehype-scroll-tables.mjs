export function rehypeScrollTables() {
    return (tree) => {
        const visit = (node) => {
            if (!node.children) return;
            node.children = node.children.map((child) => {
                if (child.type === "element" && child.tagName === "table")
                    return {
                        type: "element",
                        tagName: "div",
                        properties: { className: ["typeset-scroll"] },
                        children: [child],
                    };
                visit(child);
                return child;
            });
        };
        visit(tree);
    };
}
