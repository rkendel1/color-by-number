import { createContext, useContext } from "react";
import type { BatchStore } from "../engine/store";
import type { PictureCatalog } from "../pictures/catalog";
import type { ProjectRepository } from "../projects/repository";

export interface AppServices {
  store: BatchStore;
  repo: ProjectRepository;
  catalog: PictureCatalog;
  /** Resolves when one-time upgrades of stored data (Slice 1A -> projects) are done. Screens paint first and wait for this only to read data. */
  ready: Promise<void>;
}

export const AppContext = createContext<AppServices | null>(null);

export function useApp(): AppServices {
  const v = useContext(AppContext);
  if (!v) throw new Error("AppContext is missing");
  return v;
}
