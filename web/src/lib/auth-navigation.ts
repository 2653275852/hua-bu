/** 登录跳转共用站内地址规范，兼容 /huabu 子路径并防止登录回环和跨站跳转。 */
export function isLoginPath(pathname: string): boolean {
    const path = pathname.replace(/[/]+$/, "");
    return ["/login", "/admin/login", "/huabu/login", "/huabu/admin/login"].includes(path);
}

export function safeAuthRedirect(value: string | null): string {
    let target = (value || "").replace(/[\u0000-\u001f\u007f]/g, "");
    if (target === "/huabu" || target.startsWith("/huabu/") || target.startsWith("/huabu?") || target.startsWith("/huabu#")) target = target.slice(6) || "/";
    if (!target.startsWith("/") || target.startsWith("//") || target.split(/[?#]/, 1)[0].includes("\\")) return "/";
    const path = new URL(target, "https://canvas.invalid").pathname.replace(/\/+$/, "") || "/";
    if (isLoginPath(path)) return "/";
    return target;
}

export function loginPageHref(pathname: string, search = "", hash = "", reason = ""): string {
    const redirect = safeAuthRedirect(pathname + search + hash);
    return "/login?redirect=" + encodeURIComponent(redirect) + (reason ? "&reason=" + encodeURIComponent(reason) : "");
}

export function afterLoginHref(value: string | null, role: string): string {
    const target = safeAuthRedirect(value);
    const path = new URL(target, "https://canvas.invalid").pathname;
    return role !== "admin" && (path === "/admin" || path.startsWith("/admin/")) ? "/" : target;
}
