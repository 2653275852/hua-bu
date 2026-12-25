"use client";

/**
 * 文件职责：展示可拖动循环的首页横幅轮播，并处理横幅链接与视频预览。
 */

import { memo, useEffect, useRef, useState, type PointerEvent } from "react";
import { Button, Modal } from "antd";
import { ChevronLeft, ChevronRight, Play } from "lucide-react";

import { cn } from "@/lib/utils";

export type HomeBanner = {
    imageUrl: string;
    videoUrl?: string;
    linkUrl?: string;
    alt: string;
};

const BANNER_WIDTH = "min(calc(100vw - 2rem), clamp(420px, 34vw, 520px))";
const SIDE_BANNER_WIDTH = "min(calc(94vw - 1.88rem), clamp(394.8px, 31.96vw, 488.8px))";

const getBannerAngle = (offset: number) => (offset === 0 ? 0 : offset < 0 ? 12 : -12);
const getBannerTranslate = (offset: number) => {
    const drag = "var(--banner-drag-x, 0px)";
    const horizontal = offset < 0 ? `calc(-50% - ${SIDE_BANNER_WIDTH} + 16px + ${drag})` : offset > 0 ? `calc(-50% + ${SIDE_BANNER_WIDTH} - 16px + ${drag})` : `calc(-50% + ${drag})`;
    return `${horizontal} -50%`;
};

const getBannerTransform = (offset: number, active: boolean) => `perspective(900px) rotateY(calc(${getBannerAngle(offset)}deg - var(--banner-drag-angle, 0deg))) scale(${active ? 1.064 : 1})`;

const AnimatedBannerImage = memo(function AnimatedBannerImage({ src, alt, active }: { src: string; alt: string; active: boolean }) {
    return <img src={src} alt={alt} draggable={false} decoding="async" loading={active ? "eager" : "lazy"} fetchPriority={active ? "high" : "auto"} className="block h-full w-full select-none rounded-[inherit] object-cover" />;
});

export const HomeBannerCarousel = memo(function HomeBannerCarousel({ banners }: { banners: HomeBanner[] }) {
    // Keep an unbounded position for animation continuity; derive the visible banner index with modulo.
    const [activePosition, setActivePosition] = useState(0);
    const activeIndex = ((activePosition % banners.length) + banners.length) % banners.length;
    const [activeVideoUrl, setActiveVideoUrl] = useState("");
    const carouselRef = useRef<HTMLDivElement>(null);
    const pointerStartRef = useRef<number | null>(null);
    const draggedRef = useRef(false);
    const dragFrameRef = useRef<number | null>(null);
    const pendingDragDistanceRef = useRef(0);
    const visibleBanners = [-1, 0, 1].map((offset) => {
        const position = activePosition + offset;
        const index = ((position % banners.length) + banners.length) % banners.length;

        return {
            banner: banners[index],
            index,
            offset,
            position,
        };
    });

    const changeBanner = (step: number) => {
        setActivePosition((current) => current + step);
    };

    const selectBanner = (index: number) => {
        setActivePosition((current) => {
            const currentIndex = ((current % banners.length) + banners.length) % banners.length;

            return current + index - currentIndex;
        });
    };

    const setCardTransitionDuration = (duration: string) => {
        carouselRef.current?.style.setProperty("--banner-transition-duration", duration);
    };

    const setDragOffset = (distance: number) => {
        const progress = Math.max(-1, Math.min(1, distance / 160));
        carouselRef.current?.style.setProperty("--banner-drag-x", distance + "px");
        carouselRef.current?.style.setProperty("--banner-drag-angle", progress * 12 + "deg");
    };

    const scheduleDragOffset = (distance: number) => {
        pendingDragDistanceRef.current = distance;
        if (dragFrameRef.current !== null) return;
        dragFrameRef.current = window.requestAnimationFrame(() => {
            dragFrameRef.current = null;
            setDragOffset(pendingDragDistanceRef.current);
        });
    };

    const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
        pointerStartRef.current = event.clientX;
        draggedRef.current = false;
        setCardTransitionDuration("0ms");
        event.currentTarget.setPointerCapture(event.pointerId);
    };

    const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
        const start = pointerStartRef.current;
        if (start === null) return;
        const distance = Math.max(-180, Math.min(180, event.clientX - start));
        draggedRef.current = Math.abs(distance) > 4;
        scheduleDragOffset(distance);
    };

    const finishDrag = (step = 0) => {
        if (dragFrameRef.current !== null) {
            window.cancelAnimationFrame(dragFrameRef.current);
            dragFrameRef.current = null;
        }
        pointerStartRef.current = null;
        setCardTransitionDuration("320ms");
        if (step) changeBanner(step);
        window.requestAnimationFrame(() => setDragOffset(0));
    };

    useEffect(() => () => {
        if (dragFrameRef.current !== null) window.cancelAnimationFrame(dragFrameRef.current);
    }, []);

    const handlePointerUp = (event: PointerEvent<HTMLButtonElement>) => {
        const start = pointerStartRef.current;
        if (start === null) return;
        const distance = event.clientX - start;
        draggedRef.current = Math.abs(distance) > 4;
        finishDrag(Math.abs(distance) > 60 ? (distance < 0 ? 1 : -1) : 0);
    };

    const handlePointerCancel = () => {
        draggedRef.current = false;
        finishDrag();
    };

    const openBanner = (banner: HomeBanner, index: number, position: number) => {
        if (draggedRef.current) {
            draggedRef.current = false;
            return;
        }

        if (index !== activeIndex) {
            setActivePosition(position);
            return;
        }

        if (banner.videoUrl) setActiveVideoUrl(banner.videoUrl);
        else if (banner.linkUrl) {
            const link = banner.linkUrl;
            const target = link.startsWith("/") && !link.startsWith("//") && link !== "/huabu" && !link.startsWith("/huabu/") ? "/huabu" + link : link;
            window.open(target, "_blank", "noopener,noreferrer");
        }
    };

    return (
        <>
            <style>{`
                @media (max-width: 639px) {
                    .home-banner-carousel-card {
                        width: ${BANNER_WIDTH} !important;
                        transform: none !important;
                        translate: -50% -50% !important;
                    }

                    .home-banner-carousel-card[data-banner-offset="-1"] {
                        left: calc(-50% + var(--banner-drag-x, 0px)) !important;
                    }

                    .home-banner-carousel-card[data-banner-offset="0"] {
                        left: calc(50% + var(--banner-drag-x, 0px)) !important;
                    }

                    .home-banner-carousel-card[data-banner-offset="1"] {
                        left: calc(150% + var(--banner-drag-x, 0px)) !important;
                    }
                }
            `}</style>
            <div ref={carouselRef} className="relative h-[calc((100vw-2rem)*.5625+48px)] w-screen overflow-hidden sm:h-[310px] sm:overflow-visible">
                {visibleBanners.map(({ banner, index, offset, position }) => {
                    const active = offset === 0;
                    return (
                        <button
                            key={position}
                            type="button"
                            data-banner-card
                            data-banner-offset={offset}
                            className={cn(
                                "home-banner-carousel-card absolute top-1/2 aspect-video rounded-[22px] outline-none transition-[left,translate,transform,opacity] duration-300 [transition-timing-function:var(--motion-ease-premium)] [will-change:translate,transform] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                                (banner.linkUrl || banner.videoUrl) && "cursor-pointer",
                            )}
                            style={{
                                left: "50%",
                                width: SIDE_BANNER_WIDTH,
                                translate: getBannerTranslate(offset),
                                zIndex: active ? 3 : 1,
                                transform: getBannerTransform(offset, active),
                                transformOrigin: "center center",
                                backfaceVisibility: "hidden",
                                touchAction: "pan-y",
                                transitionDuration: "var(--banner-transition-duration, 300ms)",
                            }}
                            onPointerDown={handlePointerDown}
                            onPointerMove={handlePointerMove}
                            onPointerUp={handlePointerUp}
                            onPointerCancel={handlePointerCancel}
                            onClick={() => openBanner(banner, index, position)}
                            aria-label={banner.alt}
                        >
                            <span
                                aria-hidden
                                className={cn(
                                    "pointer-events-none absolute inset-0 rounded-2xl",
                                    active ? "shadow-[0_2px_6px_rgba(15,23,42,.14),0_20px_50px_rgba(15,23,42,.22),0_42px_100px_rgba(67,56,202,.16)]" : "shadow-[0_2px_6px_rgba(15,23,42,.1),0_12px_30px_rgba(15,23,42,.14)]",
                                )}
                            />
                            <span className="relative isolate block size-full overflow-hidden rounded-[22px] border border-white/15 bg-muted">
                                <AnimatedBannerImage src={banner.imageUrl} alt={banner.alt} active={active} />
                                {active && banner.videoUrl ? (
                                    <span className="absolute inset-0 grid place-items-center bg-black/10">
                                        <span className="grid size-12 place-items-center rounded-full border border-white/20 bg-black/45 text-white shadow-xl backdrop-blur-xl transition-transform duration-300 [transition-timing-function:var(--motion-ease-premium)] hover:scale-105">
                                            <Play className="ml-0.5 size-5 fill-current" />
                                        </span>
                                    </span>
                                ) : null}
                            </span>
                        </button>
                    );
                })}
                <Button
                    type="text"
                    shape="circle"
                    className="surface-floating !absolute !top-1/2 !z-10 !hidden !size-10 !-translate-y-1/2 !text-foreground transition-transform active:!scale-95 sm:!inline-flex"
                    style={{ left: "calc(50% - min(742px, calc(50vw - 32px)))" }}
                    icon={<ChevronLeft className="size-5" />}
                    onClick={() => changeBanner(-1)}
                    aria-label="上一张"
                />
                <Button
                    type="text"
                    shape="circle"
                    className="surface-floating !absolute !top-1/2 !z-10 !hidden !size-10 !-translate-y-1/2 !text-foreground transition-transform active:!scale-95 sm:!inline-flex"
                    style={{ right: "calc(50% - min(742px, calc(50vw - 32px)))" }}
                    icon={<ChevronRight className="size-5" />}
                    onClick={() => changeBanner(1)}
                    aria-label="下一张"
                />
            </div>
            <div className="mt-1 flex items-center justify-center gap-2" aria-label="Banner 切换">
                {banners.map((banner, index) => (
                    <button
                        key={banner.imageUrl}
                        type="button"
                        className={cn("h-1.5 rounded-full transition-[width,background-color] duration-300 [transition-timing-function:var(--motion-ease-premium)]", index === activeIndex ? "w-7 bg-primary" : "w-2 bg-border hover:bg-muted-foreground/45")}
                        onClick={() => selectBanner(index)}
                        aria-label={"切换到第 " + (index + 1) + " 张"}
                    />
                ))}
            </div>
            <Modal open={Boolean(activeVideoUrl)} footer={null} centered width={960} destroyOnHidden onCancel={() => setActiveVideoUrl("")}>
                {activeVideoUrl ? <video key={activeVideoUrl} src={activeVideoUrl} controls autoPlay playsInline className="max-h-[78vh] w-full bg-black object-contain" /> : null}
            </Modal>
        </>
    );
});
