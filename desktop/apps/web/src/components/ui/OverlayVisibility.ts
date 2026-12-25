import { createContext } from 'react';

/** Suspend overlays with their owning surface while retaining the owner's draft. */
export const OverlayVisibilityContext = createContext(true);
