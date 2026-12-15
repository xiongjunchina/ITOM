import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type AssistantViewMode = 'docked' | 'drawer';

interface AssistantState {
  open: boolean;
  mode: AssistantViewMode;
  width: number;
  setOpen: (open: boolean) => void;
  toggleOpen: () => void;
  setMode: (mode: AssistantViewMode) => void;
  setWidth: (width: number) => void;
}

export const useAssistantStore = create<AssistantState>()(
  persist(
    (set) => ({
      open: false,
      mode: 'docked',
      width: 460,
      setOpen: (open) => set({ open }),
      toggleOpen: () => set((state) => ({ open: !state.open })),
      setMode: (mode) => set({ mode }),
      setWidth: (width) => set({ width }),
    }),
    {
      name: 'itom-assistant-settings',
      partialize: (state) => ({ mode: state.mode, width: state.width }),
    },
  ),
);
