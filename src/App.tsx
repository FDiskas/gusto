import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { AppHeader } from '@/components/AppHeader';
import { BottomNav } from '@/components/BottomNav';
import { DiscoverTab } from '@/components/DiscoverTab';
import { FamilyShareModal } from '@/components/FamilyShareModal';
import { FridgeTab } from '@/components/FridgeTab';
import { LandingPage } from '@/components/LandingPage';
import { PageContainer } from '@/components/PageContainer';
import { RecipeDetailView } from '@/components/RecipeDetailView';
import { RecipeEditorModal } from '@/components/RecipeEditorModal';
import { SavedTab } from '@/components/SavedTab';
import { StatusBanner } from '@/components/StatusBanner';
import { Toast } from '@/components/Toast';
import { UpdateBanner } from '@/components/UpdateBanner';
import { DEMO_USER } from '@/domain/constants';
import type { AppTab, Recipe, RecipeListHandlers, UserProfile } from '@/domain/types';
import { useAppUpdate } from '@/hooks/useAppUpdate';
import { useGoogleClientId } from '@/hooks/useGoogleClientId';
import { useRecipeLibrary } from '@/hooks/useRecipeLibrary';
import { goBackOr, navigate, useRoute } from '@/hooks/useRoute';
import { useToast } from '@/hooks/useToast';
import { I18nProvider, useTranslate } from '@/i18n';
import { DISCOVER_ROUTE, recipeRoute, tabRoute } from '@/lib/route';
import { GoogleDriveDocsService } from '@/services/google-drive';
import { requestGoogleAccess, type GoogleAccess } from '@/services/google-identity';
import { clearGoogleSession, isSessionActive, loadGoogleSession, saveGoogleSession } from '@/services/google-session';

export default function App() {
  return (
    <I18nProvider>
      <AppContent />
    </I18nProvider>
  );
}

function AppContent() {
  const { t } = useTranslate();
  const { toast, notify } = useToast();
  const { updateReady, applyUpdate } = useAppUpdate();
  const { clientId, setClientId, isFromEnv } = useGoogleClientId();

  const [user, setUser] = useState<UserProfile | null>(null);
  /** Starts true when a stored Google session is about to be restored, so the landing page does not flash */
  const [authLoading, setAuthLoading] = useState(() => loadGoogleSession() !== null);
  const [authError, setAuthError] = useState<string | null>(null);

  const library = useRecipeLibrary({
    userName: user?.name,
    notify,
    onSyncError: setAuthError,
  });

  const route = useRoute();
  /** The tab stays selected while a recipe is open on top of it, so closing the recipe returns to the same tab */
  const [activeTab, setActiveTab] = useState<AppTab>('discover');
  if (route.page === 'tab' && route.tab !== activeTab) setActiveTab(route.tab);
  const activeRecipeId = route.page === 'recipe' ? route.recipeId : null;
  /** `undefined` = editor closed, `null` = creating a new recipe */
  const [editingRecipe, setEditingRecipe] = useState<Recipe | null | undefined>(undefined);
  const [showFamilyModal, setShowFamilyModal] = useState(false);

  const activeRecipe = library.recipes.find((recipe) => recipe.id === activeRecipeId) ?? null;

  const startGoogleSession = async (access: GoogleAccess) => {
    saveGoogleSession(access);
    setUser({
      name: access.profile.name || 'Google User',
      email: access.profile.email || '',
      avatar: access.profile.picture,
      isDemo: false,
    });
    await library.connectGoogle(new GoogleDriveDocsService(access.accessToken));
  };

  useEffect(() => {
    const stored = loadGoogleSession();
    if (!stored) return;

    const restoreSession = async () => {
      try {
        const access = isSessionActive(stored)
          ? stored
          : await requestGoogleAccess(clientId, {
              prompt: 'none',
              loginHint: stored.profile.email,
            });
        await startGoogleSession(access);
      } catch {
        clearGoogleSession();
      } finally {
        setAuthLoading(false);
      }
    };
    void restoreSession();
  }, []);

  /** A link to a recipe that is gone (or not shared with this user) goes back to the list instead of a blank page */
  useEffect(() => {
    if (!user || !activeRecipeId || activeRecipe || library.syncing) return;
    notify(t('toast.recipeNotFound'));
    navigate(DISCOVER_ROUTE, { replace: true });
  }, [user, activeRecipeId, activeRecipe, library.syncing, notify, t]);

  /** The landing page can be scrolled down when the user logs in. The app shell must start at the top so the header is visible. */
  useEffect(() => {
    if (user) window.scrollTo(0, 0);
  }, [user]);

  const handleGoogleLogin = async () => {
    setAuthError(null);
    if (!clientId.trim()) {
      setAuthError(t('error.missingClientId'));
      return;
    }

    setAuthLoading(true);
    try {
      await startGoogleSession(await requestGoogleAccess(clientId.trim()));
    } catch {
      setAuthError(t('error.authFailed'));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleDemoLogin = () => {
    setAuthError(null);
    setUser({ ...DEMO_USER, isDemo: true });
    library.startDemo();
  };

  const handleLogout = () => {
    clearGoogleSession();
    setUser(null);
    library.disconnect();
    navigate(DISCOVER_ROUTE, { replace: true });
    setEditingRecipe(undefined);
    setShowFamilyModal(false);
  };

  const closeRecipe = () => goBackOr(DISCOVER_ROUTE);

  /** Leaves the recipe in the same render that removes it, so the not-found redirect above does not fire for it */
  const handleDeleteRecipe = async (id: string) => {
    navigate(DISCOVER_ROUTE, { replace: true });
    await library.deleteRecipe(id);
  };

  const listHandlers: RecipeListHandlers = {
    onOpen: (recipe) => navigate(recipeRoute(recipe.id)),
    onToggleSave: (recipe, event) => {
      event.stopPropagation();
      void library.toggleSaved(recipe);
    },
  };

  if (!user) {
    return (
      <LandingPage
        clientId={clientId}
        setClientId={setClientId}
        clientIdFromEnv={isFromEnv}
        onGoogleLogin={handleGoogleLogin}
        onDemoLogin={handleDemoLogin}
        authLoading={authLoading}
        authError={authError}
      />
    );
  }

  return (
    <>
      <div className="h-dvh overflow-hidden bg-surface">
        <div className="w-full pt-[env(safe-area-inset-top)] h-dvh flex flex-col relative overflow-hidden">
          <StatusBanner isDemo={user.isDemo} syncing={library.syncing} />

          <AppHeader
            collaboratorCount={library.collaborators.length}
            syncing={library.syncing}
            onOpenFamily={() => setShowFamilyModal(true)}
            onSync={library.sync}
            onLogout={handleLogout}
          />

          {/* Tabs stay mounted so search text and fridge items survive tab switches */}
          <main className="flex-1 overflow-y-auto overscroll-contain pb-[calc(7rem+env(safe-area-inset-bottom))]">
            <PageContainer>
              <div hidden={activeTab !== 'discover'}>
                <DiscoverTab
                  recipes={library.recipes}
                  handlers={listHandlers}
                  onAddRecipe={() => setEditingRecipe(null)}
                  onOpenFridge={() => navigate(tabRoute('fridge'))}
                />
              </div>
              <div hidden={activeTab !== 'fridge'}>
                <FridgeTab recipes={library.recipes} handlers={listHandlers} />
              </div>
              <div hidden={activeTab !== 'saved'}>
                <SavedTab recipes={library.recipes} handlers={listHandlers} />
              </div>
            </PageContainer>
          </main>

          <div className="fixed inset-x-0 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-20 pointer-events-none">
            <PageContainer className="flex justify-end">
              <button
                onClick={() => setEditingRecipe(null)}
                className="pointer-events-auto w-13 h-13 rounded-full bg-brand hover:bg-brand-hover active:scale-95 text-white shadow-lg flex items-center justify-center transition-all cursor-pointer"
                aria-label={t('editor.newTitle')}
              >
                <Plus className="w-6 h-6" />
              </button>
            </PageContainer>
          </div>

          <BottomNav activeTab={activeTab} onChange={(tab) => navigate(tabRoute(tab))} />

          {updateReady ? <UpdateBanner onUpdate={applyUpdate} /> : toast && <Toast message={toast} />}
        </div>
      </div>

      {activeRecipe && (
        <RecipeDetailView
          recipe={activeRecipe}
          onClose={closeRecipe}
          onEdit={setEditingRecipe}
          onDelete={handleDeleteRecipe}
          onToggleSave={listHandlers.onToggleSave}
        />
      )}

      {editingRecipe !== undefined && (
        <RecipeEditorModal
          initial={editingRecipe}
          onClose={() => setEditingRecipe(undefined)}
          onSave={async (draft, existingId) => {
            await library.saveRecipe(draft, existingId);
          }}
        />
      )}

      {showFamilyModal && (
        <FamilyShareModal
          collaborators={library.collaborators}
          folderId={library.folderId}
          canInvite={library.canInvite}
          sharedFolders={library.sharedFolders}
          onLeave={library.leaveSharedFolder}
          onSetHidden={library.setSharedFolderHidden}
          onInvite={library.inviteCollaborator}
          onRemove={library.removeCollaborator}
          onClose={() => setShowFamilyModal(false)}
        />
      )}
    </>
  );
}
