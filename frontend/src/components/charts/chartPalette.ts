import type { BarSeriesOption, LineSeriesOption } from "echarts/charts";
import type {
  GridComponentOption,
  LegendComponentOption,
  TooltipComponentOption,
} from "echarts/components";
import type { ComposeOption } from "echarts/core";
import type { ResolvedTheme } from "@/lib/theme";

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
      accent: "#8774E1",
      success: "#4CC764",
      warning: "#F0B429",
      danger: "#EC5B56",
      scheduled: "#5EB5F7",
      series: ["#8774E1", "#4CC764", "#5EB5F7", "#F0B429", "#EC5B56"],
      text: "#FFFFFF",
      textSecondary: "#AAAAAA",
      axisLine: "rgba(255, 255, 255, 0.12)",
      splitLine: "rgba(255, 255, 255, 0.08)",
      tooltipBg: "#212121",
      tooltipBorder: "rgba(255, 255, 255, 0.12)",
      surface: "#212121",
    };
  }
  return {
    accent: "#3390EC",
    success: "#4FAE4E",
    warning: "#FB8C00",
    danger: "#E53935",
    scheduled: "#8774E1",
    series: ["#3390EC", "#4FAE4E", "#8774E1", "#FB8C00", "#E53935"],
    text: "#000000",
    textSecondary: "#707579",
    axisLine: "rgba(0, 0, 0, 0.12)",
    splitLine: "rgba(0, 0, 0, 0.06)",
    tooltipBg: "#FFFFFF",
    tooltipBorder: "rgba(0, 0, 0, 0.1)",
    surface: "#FFFFFF",
  };
}
