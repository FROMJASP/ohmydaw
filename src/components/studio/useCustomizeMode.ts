"use client";

import { customizeCardNow, type CustomizeSection } from "@/lib/customize";
import { useSyncExternalStore } from "react";
import { customizeModeNow, onCustomizeMode } from "@/lib/customize";

/** Of de studio in de Customize-stand staat (src/lib/customize.ts). */
export function useCustomizeMode(): boolean {
  return useSyncExternalStore(onCustomizeMode, customizeModeNow, () => false);
}

/** Het open kaartje van Customize (null: geen). */
export function useCustomizeCard(): CustomizeSection | null {
  return useSyncExternalStore(onCustomizeMode, customizeCardNow, () => null);
}
