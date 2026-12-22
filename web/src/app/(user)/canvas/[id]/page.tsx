/** 动态画布路由入口；将需要浏览器状态和交互的工作区交给客户端页面。 */

import CanvasClientPage from "./canvas-client-page";

export default function CanvasPage() {
    return <CanvasClientPage />;
}
