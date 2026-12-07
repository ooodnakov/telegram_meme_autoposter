import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart } from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import {
  getChartPalette,
  type ChartPalette,
  type EChartOption,
} from "@/components/charts/chartPalette";
import { useTheme } from "@/providers/theme-context";
import { cn } from "@/lib/utils";

echarts.use([
  BarChart,
  LineChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
]);

export type { ChartPalette, EChartOption };

export interface EChartProps {
  option: EChartOption;
  height?: number | string;
  className?: string;
  ariaLabel?: string;
}

export function EChart({
  option,
  height = 280,
  className,
  ariaLabel,
}: EChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }

    let chart: echarts.ECharts | null = null;
    try {
      chart = echarts.init(element, undefined, { renderer: "canvas" });
      instanceRef.current = chart;
    } catch {
      // Guard headless test environments without full Canvas 2D support.
      return;
    }

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        chart?.resize();
      });
      resizeObserver.observe(element);
    }

    return () => {
      resizeObserver?.disconnect();
      chart?.dispose();
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = instanceRef.current;
    if (!chart) {
      return;
    }
    const palette = getChartPalette(resolvedTheme);
    chart.setOption(
      {
        backgroundColor: "transparent",
        textStyle: {
          color: palette.textSecondary,
          fontFamily:
            'Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
        },
        ...option,
      },
      { notMerge: true },
    );
  }, [option, resolvedTheme]);

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={ariaLabel}
      style={{ height: typeof height === "number" ? `${height}px` : height }}
      className={cn("w-full min-w-0", className)}
    />
  );
}
