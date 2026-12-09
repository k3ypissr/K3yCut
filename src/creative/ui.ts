/**
 * Creative-tools UI state (Step 10, web-only).
 *
 * Which keyframe the timeline / Inspector curve editor is editing,
 * and which transition is selected in the Project panel. UI state
 * only — never part of the project, never saved to a `.k3y`.
 */

import { create } from "zustand";

export interface SelectedKeyframe {
  clipId: string;
  property: string;
  timeUs: number;
}

interface CreativeUiState {
  selectedKeyframe: SelectedKeyframe | null;
  selectKeyframe: (keyframe: SelectedKeyframe | null) => void;
  selectedTransitionId: string | null;
  selectTransition: (transitionId: string | null) => void;
  /**
   * Inspector section the Clip menu asked to reveal ("Speed"), or
   * null. The Inspector expands + scrolls to it, then clears it.
   * (Audit fix: Clip > Speed… was a fake "Coming soon" even though
   * the Speed controls already exist in the Inspector.)
   */
  revealSection: string | null;
  requestRevealSection: (section: string) => void;
  clearRevealSection: () => void;
}

export const useCreativeUiStore = create<CreativeUiState>()((set) => ({
  selectedKeyframe: null,
  selectKeyframe: (keyframe) => set({ selectedKeyframe: keyframe }),
  selectedTransitionId: null,
  selectTransition: (transitionId) => set({ selectedTransitionId: transitionId }),
  revealSection: null,
  requestRevealSection: (section) => set({ revealSection: section }),
  clearRevealSection: () => set({ revealSection: null }),
}));
