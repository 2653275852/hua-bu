"use client";

/**
 * 文件职责：处理账号登录、可选注册和 OAuth 回调，并限制登录后站内跳转地址。
 */

import { LockOutlined, UserOutlined } from "@ant-design/icons";
import { App, Button, Form, Input, Segmented, Space } from "antd";
import { ArrowLeft, Layers3, Sparkles, WandSparkles } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import { fetchCurrentUser } from "@/services/api/auth";
import { useConfigStore } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { afterLoginHref, safeAuthRedirect } from "@/lib/auth-navigation";

type LoginFormValues = {
    username: string;
    password: string;
    confirmPassword?: string;
};

// 仅放行站内相对路径，拦截开放重定向。浏览器会忽略 URL 中的 Tab/换行/回车，并把
// //host 或 /\host 解析为协议相对的跨站地址，因此先剥离控制字符，再拒绝 // 与 /\ 前缀。
function safeRedirect(value: string | null): string {
    return safeAuthRedirect(value);
}

export default function LoginPage() {
    return (
        <Suspense fallback={null}>
            <LoginContent />
        </Suspense>
    );
}

function LoginContent() {
    const { message } = App.useApp();
    const router = useRouter();
    const searchParams = useSearchParams();
    const login = useUserStore((state) => state.login);
    const register = useUserStore((state) => state.register);
    const setSession = useUserStore((state) => state.setSession);
    const isLoading = useUserStore((state) => state.isLoading);
    const linuxDoEnabled = useConfigStore((state) => state.publicSettings?.auth?.linuxDo?.enabled === true);
    const allowRegister = useConfigStore((state) => state.publicSettings?.auth?.allowRegister !== false);
    const [mode, setMode] = useState<"login" | "register">("login");
    const redirect = safeRedirect(searchParams.get("redirect"));

    useEffect(() => {
        const token = searchParams.get("token");
        const error = searchParams.get("error");
        if (error) message.error(error);
        if (!token) return;
        // OAuth callback tokens are accepted only after the API confirms the associated user.
        void fetchCurrentUser(token).then((user) => {
            setSession(token, user);
            message.success("登录成功");
            router.replace(afterLoginHref(redirect, user.role));
        });
    }, [message, redirect, router, searchParams, setSession]);

    useEffect(() => {
        if (!allowRegister && mode === "register") setMode("login");
    }, [allowRegister, mode]);

    const submit = async (values: LoginFormValues) => {
        try {
            if (mode === "register" && !allowRegister) {
                message.error("当前未开放注册");
                return;
            }
            if (mode === "register" && values.password !== values.confirmPassword) {
                message.error("两次输入的密码不一致");
                return;
            }
            const action = mode === "register" ? register : login;
            const user = await action({ username: values.username, password: values.password });
            message.success(mode === "register" ? "注册成功" : "登录成功");
            router.replace(afterLoginHref(redirect, user.role));
        } catch (error) {
            message.error(error instanceof Error ? error.message : "登录失败");
        }
    };

    return (
        <main className="app-workspace-bg h-full min-h-0 overflow-y-auto px-4 py-4 sm:px-6 sm:py-6 lg:p-8">
            <section className="mx-auto grid min-h-full w-full max-w-6xl overflow-hidden rounded-[28px] border border-border/70 bg-card/80 shadow-[var(--surface-shadow-floating)] backdrop-blur-xl lg:grid-cols-[1.12fr_.88fr]">
                <div className="relative hidden min-h-[680px] overflow-hidden bg-[#111329] lg:block">
                    <img src="/huabu/banners/canvas-agent.webp" alt="AI 短剧创作画布" className="absolute inset-0 h-full w-full object-cover opacity-65" />
                    <div className="absolute inset-0 bg-[linear-gradient(135deg,rgba(17,19,41,.18),rgba(17,19,41,.86)_70%,#111329)]" />
                    <div className="relative flex h-full flex-col justify-between p-10 text-white xl:p-12">
                        <Link href="/" className="inline-flex w-fit items-center gap-2 text-sm text-white/75 transition-colors hover:text-white">
                            <ArrowLeft className="size-4" /> 返回创作首页
                        </Link>
                        <div className="max-w-lg">
                            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs text-white/80 backdrop-blur-xl">
                                <Sparkles className="size-3.5" /> AI Creative Workspace
                            </div>
                            <h1 className="text-5xl font-semibold leading-[1.05] tracking-[-0.04em]">让创意在同一张画布上持续生长</h1>
                            <p className="mt-5 max-w-md text-base leading-7 text-white/66">从剧本、参考素材到镜头和成片任务，保留完整上下文，随时继续创作。</p>
                            <div className="mt-8 flex gap-6 text-sm text-white/70">
                                <span className="inline-flex items-center gap-2">
                                    <Layers3 className="size-4" /> 多模态画布
                                </span>
                                <span className="inline-flex items-center gap-2">
                                    <WandSparkles className="size-4" /> 创作 Agent
                                </span>
                            </div>
                        </div>
                    </div>
                </div>
                <div className="flex items-center justify-center p-6 sm:p-10 lg:p-12">
                    <div className="w-full max-w-[420px]">
                        <div className="mb-8">
                            <div className="mb-7 flex items-center gap-3">
                                <img src="/huabu/logo.svg" alt="AI 短剧开发版" width={64} height={64} className="size-16 shrink-0 object-contain" />
                                <div className="min-w-0">
                                    <div className="text-xl font-semibold tracking-wider text-foreground">AI 短剧 · 开发版</div>
                                    <div className="mt-1 text-[10px] tracking-[0.18em] text-muted-foreground">DEVELOPMENT</div>
                                    <div className="mt-1.5 text-xs leading-5 text-muted-foreground">独立开发环境 · 7400</div>
                                </div>
                            </div>
                            <h2 className="text-3xl font-semibold tracking-[-0.03em] text-foreground">{mode === "register" ? "创建账号" : "欢迎回来"}</h2>
                            <p className="mt-3 text-sm leading-6 text-muted-foreground">{mode === "register" ? "注册后即可保存画布并同步创作资产。" : searchParams.get("reason") ? "登录状态已失效，请重新登录。登录后返回刚才的页面，本机草稿保留。" : "登录后继续你的画布、素材与生成任务。"}</p>
                        </div>

                        <Form<LoginFormValues> layout="vertical" size="large" requiredMark={false} onFinish={submit}>
                            <Form.Item>
                                <Segmented
                                    block
                                    value={mode}
                                    onChange={(value) => setMode(value as "login" | "register")}
                                    options={
                                        allowRegister
                                            ? [
                                                  { label: "登录", value: "login" },
                                                  { label: "注册", value: "register" },
                                              ]
                                            : [{ label: "登录", value: "login" }]
                                    }
                                />
                            </Form.Item>
                            <Form.Item name="username" label={<span className="font-medium text-foreground">用户名</span>} rules={[{ required: true, message: "请输入用户名" }]}>
                                <Input prefix={<UserOutlined />} autoComplete="username" />
                            </Form.Item>
                            <Form.Item name="password" label={<span className="font-medium text-foreground">密码</span>} rules={[{ required: true, message: "请输入密码" }]}>
                                <Input.Password prefix={<LockOutlined />} autoComplete="current-password" />
                            </Form.Item>
                            {mode === "register" ? (
                                <Form.Item name="confirmPassword" label={<span className="font-medium text-foreground">确认密码</span>} rules={[{ required: true, message: "请再次输入密码" }]}>
                                    <Input.Password prefix={<LockOutlined />} autoComplete="new-password" />
                                </Form.Item>
                            ) : null}
                            <Space orientation="vertical" size={12} style={{ width: "100%" }}>
                                <Button block type="primary" htmlType="submit" loading={isLoading} className="!h-11 !rounded-xl !font-medium !shadow-[0_10px_24px_color-mix(in_oklab,var(--primary)_20%,transparent)]">
                                    {mode === "register" ? "注册" : "登录"}
                                </Button>
                                {linuxDoEnabled ? (
                                    <Button block className="!h-11 !rounded-xl" href={`/huabu/api/auth/linux-do/authorize?redirect=${encodeURIComponent(redirect)}`} icon={<img src="/huabu/icons/linuxdo.svg" alt="" width={18} height={18} />}>
                                        使用 Linux.do 登录
                                    </Button>
                                ) : null}
                            </Space>
                        </Form>
                        <Link href="/" className="mt-6 inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground lg:hidden">
                            <ArrowLeft className="size-4" /> 返回首页
                        </Link>
                    </div>
                </div>
            </section>
        </main>
    );
}
