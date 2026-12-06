import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart } from "echarts/charts";
import type { BarSeriesOption, LineSeriesOption } from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
} from "echarts/components";
import type {
  GridComponentOption,
  LegendComponentOption,
  TooltipComponentOption,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { ComposeOption } from "echarts/core";
import type { ResolvedTheme } from "@/lib/theme";
import { useTheme } from "@/providers/ThemeProvider";
import { cn } from "@/lib/utils";

echarts.use([
  BarChart,
  LineChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
]);

export type EChartOption = ComposeOption<
  | BarSeriesOption
  | LineSeriesOption
  | GridComponentOption
  | LegendComponentOption
  | TooltipComponentOption
>;

export interface ChartPalette {
  accent: string;
  success: string;
  warning: string;
  danger: string;
  scheduled: string;
  series: readonly [string, string, string, string, string];
  text: string;
  textSecondary: string;
  axisLine: string;
  splitLine: string;
  tooltipBg: string;
  tooltipBorder: string;
  surface: string;
}

export function getChartPalette(theme: ResolvedTheme): ChartPalette {
  if (theme === "dark") {
    return {
      accent: "#4EA4F6",
      success: "#4CC764",
      warning: "#F0B429",
      danger: "#EC5B56",
      scheduled: "#9B8AFA",
      series: ["#4EA4F6", "#4CC764", "#9B8AFA", "#F0B429", "#EC5B56"],
      text: "#F5F5F5",
      textSecondary: "#8D9AA8",
      axisLine: "rgba(255, 255, 255, 0.12)",
      splitLine: "rgba(255, 255, 255, 0.06)",
      tooltipBg: "#17212B",
      tooltipBorder: "rgba(255, 255, 255, 0.12)",
      surface: "#17212B",
    };
  }
  return {
    accent: "#3390EC",
    success: "#31B545",
    warning: "#D9820B",
    danger: "#E53935",
    scheduled: "#6C5CE7",
    series: ["#3390EC", "#31B545", "#6C5CE7", "#D9820B", "#E53935"],
    text: "#0F1419",
    textSecondary: "#707579",
    axisLine: "rgba(15, 20, 25, 0.12)",
    splitLine: "rgba(15, 20, 25, 0.06)",
    tooltipBg: "#FFFFFF",
    tooltipBorder: "rgba(15, 20, 25, 0.1)",
    surface: "#FFFFFF",
  };
}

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
            'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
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
