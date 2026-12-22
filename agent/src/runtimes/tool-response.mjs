// Match a complete leaked invocation envelope, not quoted documentation.
// Model-authored markup is never executed as a substitute for native tools.
export function isLeakedToolResponse(text) {
    return typeof text === "string" && /^\s*<([｜|])DSML\1\s*calls>\s*<([｜|])DSML\2\s*invoke\s+name=["']mcp__infinite-canvas__/.test(text)
        && /<\/([｜|])DSML\1\s*calls>\s*$/.test(text);
}
