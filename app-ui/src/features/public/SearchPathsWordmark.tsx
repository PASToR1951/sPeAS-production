import { useEffect, useRef } from "react";

const padding = 40;
const radius = 64;

export function SearchPathsWordmark() {
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const wrapper = wrapperRef.current!;
    const text = textRef.current!;
    const canvas = canvasRef.current!;
    const motion = window.matchMedia("(prefers-reduced-motion: no-preference) and (forced-colors: none)");
    let context: CanvasRenderingContext2D | null = null;
    let dots: { homeX: number; homeY: number; x: number; y: number }[] = [];
    let pointer: { x: number; y: number } | null = null;
    let frame = 0;
    let previousTime = 0;

    function reset() {
      cancelAnimationFrame(frame);
      frame = 0;
      previousTime = 0;
      pointer = null;
      dots = [];
      delete wrapper.dataset.particles;
    }

    function sample() {
      context ??= canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return;
      const width = text.offsetWidth;
      const height = text.offsetHeight;
      if (!width || !height) return;
      canvas.width = width;
      canvas.height = height;
      const style = getComputedStyle(text);
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      if ("letterSpacing" in context) context.letterSpacing = style.letterSpacing;
      const word = text.textContent ?? "";
      const metrics = context.measureText(word);
      const baseline = (height + metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2;
      context.fillText(word, 0, baseline, width);
      const { data } = context.getImageData(0, 0, width, height);
      for (let y = 1; y < height; y += 3) {
        for (let x = 1; x < width; x += 3) {
          if (data[(y * width + x) * 4 + 3] < 128) continue;
          dots.push({ homeX: x + padding, homeY: y + padding, x: x + padding, y: y + padding });
        }
      }
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round((width + padding * 2) * scale);
      canvas.height = Math.round((height + padding * 2) * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.fillStyle = getComputedStyle(wrapper).color;
      context.globalAlpha = 0.82;
    }

    function draw(time: number) {
      frame = 0;
      if (!context) return;
      const elapsed = previousTime ? time - previousTime : 16;
      const easing = 1 - Math.exp(-elapsed / 65);
      previousTime = time;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.beginPath();
      let moving = false;
      for (const dot of dots) {
        let x = dot.homeX;
        let y = dot.homeY;
        if (pointer) {
          const dx = x - pointer.x;
          const dy = y - pointer.y;
          const distance = Math.hypot(dx, dy);
          if (distance > 0 && distance < radius) {
            const push = 34 * (1 - distance / radius) ** 1.4 / distance;
            x += dx * push;
            y += dy * push;
          }
        }
        dot.x += (x - dot.x) * easing;
        dot.y += (y - dot.y) * easing;
        if (Math.abs(x - dot.x) + Math.abs(y - dot.y) > 0.2) moving = true;
        context.moveTo(dot.x + 0.95, dot.y);
        context.arc(dot.x, dot.y, 0.95, 0, Math.PI * 2);
      }
      context.fill();
      if (moving) frame = requestAnimationFrame(draw);
      else if (!pointer) reset();
      else previousTime = 0;
    }

    function move(event: PointerEvent) {
      if (event.pointerType !== "mouse" || !motion.matches) return;
      if (!dots.length) sample();
      if (!dots.length) return;
      const bounds = wrapper.getBoundingClientRect();
      pointer = { x: event.clientX - bounds.left + padding, y: event.clientY - bounds.top + padding };
      wrapper.dataset.particles = "";
      if (!frame) frame = requestAnimationFrame(draw);
    }

    function leave() {
      if (!pointer) return;
      pointer = null;
      if (!frame) frame = requestAnimationFrame(draw);
    }

    wrapper.addEventListener("pointermove", move);
    wrapper.addEventListener("pointerleave", leave);
    window.addEventListener("resize", reset);
    motion.addEventListener("change", reset);
    return () => {
      reset();
      wrapper.removeEventListener("pointermove", move);
      wrapper.removeEventListener("pointerleave", leave);
      window.removeEventListener("resize", reset);
      motion.removeEventListener("change", reset);
    };
  }, []);

  return (
    <span className="peas-public-keywords__mark" aria-hidden="true" ref={wrapperRef}>
      <span className="peas-public-keywords__wordmark" ref={textRef}>PeAS</span>
      <canvas className="peas-public-keywords__particles" ref={canvasRef} />
    </span>
  );
}
