"use client";

import { useSyncExternalStore } from "react";
import { customizeModeNow, onCustomizeMode } from "@/lib/customize";

/** Of de studio in de Customize-stand staat (src/lib/customize.ts). */
export function useCustomizeMode(): boolean {
  return useSyncExternalStore(onCustomizeMode, customizeModeNow, () => false);
}
