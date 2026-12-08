import type React from 'react';

export type AppTab = 'discover' | 'fridge' | 'saved';

export type TagId = 'quick' | 'vegetarian' | 'desserts' | 'soups' | 'dinner';

export interface Recipe {
  id: string; // Google Drive File ID (Google Doc ID)
  title: string;
  prepTime: number; // minutes
  tags: TagId[];
  imageUrl: string;
  photoInDoc?: boolean; // The photo lives inside the Google Doc itself (no separate Drive file)
  ingredients: string[];
  steps: string[];
  saved: boolean;
  docUrl: string;
  updatedAt: string;
  authorName?: string;
  readOnly?: boolean; // Shared with the user as view-only: it cannot be edited or deleted
}

export type RecipeInput = Omit<Recipe, 'id' | 'docUrl' | 'updatedAt'>;

/** Recipe form data plus an optional freshly uploaded photo (already resized) */
export interface RecipeDraft extends RecipeInput {
  photo?: Blob;
}

export interface Collaborator {
  id: string;
  email: string;
  displayName: string;
  role: 'owner' | 'writer' | 'reader';
}

/** A family folder of someone else that the user can open */
export interface SharedFolder {
  id: string;
  ownerName: string;
  ownerEmail: string;
  role: 'writer' | 'reader';
  /** Hidden in the app on this device (it stays shared with the user in Google Drive) */
  hidden?: boolean;
}

export interface UserProfile {
  name: string;
  email: string;
  avatar?: string;
  isDemo: boolean;
}

/** Callbacks shared by every tab that renders a list of recipe cards */
export interface RecipeListHandlers {
  onOpen: (recipe: Recipe) => void;
  onToggleSave: (recipe: Recipe, e: React.MouseEvent) => void;
}
