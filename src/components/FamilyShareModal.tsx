import { useState } from 'react';
import type React from 'react';
import { Users, ExternalLink, X, Trash2, FolderOpen, UserPlus, Shield, LogOut, Eye, EyeOff } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { FOLDER_NAME } from '@/domain/constants';
import type { Collaborator, SharedFolder } from '@/domain/types';

/** A folder somebody else shared with the user: who shares it, the user's rights, and a way to leave */
function SharedFolderRow({
  folder,
  onLeave,
  onSetHidden,
}: {
  folder: SharedFolder;
  onLeave: (folderId: string) => Promise<void>;
  onSetHidden: (folderId: string, hidden: boolean) => Promise<void>;
}) {
  const { t } = useTranslate();
  const [confirming, setConfirming] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const owner = folder.ownerName || folder.ownerEmail;

  const [failed, setFailed] = useState(false);
  const isViewer = folder.role === 'reader';
  const driveUrl = `https://drive.google.com/drive/folders/${folder.id}`;

  const leave = async () => {
    setLeaving(true);
    setFailed(false);
    try {
      await onLeave(folder.id);
    } catch {
      setFailed(true);
    } finally {
      setLeaving(false);
      setConfirming(false);
    }
  };

  return (
    <div className={`p-3 rounded-2xl bg-white border border-line space-y-2.5 ${folder.hidden ? 'opacity-60' : ''}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-full bg-brand-soft text-brand-ink font-extrabold text-xs flex items-center justify-center shrink-0">
            {owner.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-ink truncate">{owner}</p>
            {folder.ownerEmail && folder.ownerEmail !== owner && (
              <p className="text-xs text-muted truncate">{folder.ownerEmail}</p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="px-2 py-0.5 rounded-full bg-brand-soft text-[11px] font-semibold text-brand">
            {folder.role === 'writer' ? t('family.role.writer') : t('family.role.reader')}
          </span>
          {isViewer && (
            <button
              type="button"
              onClick={() => void onSetHidden(folder.id, !folder.hidden)}
              className="inline-flex items-center gap-1 p-1.5 rounded-lg text-xs font-semibold text-subtle hover:text-brand-ink hover:bg-surface-muted transition-colors cursor-pointer"
            >
              {folder.hidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{folder.hidden ? t('family.show') : t('family.hide')}</span>
            </button>
          )}
          {!isViewer && !confirming && (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="inline-flex items-center gap-1 p-1.5 rounded-lg text-xs font-semibold text-subtle hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
              title={t('family.leave')}
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t('family.leave')}</span>
            </button>
          )}
        </div>
      </div>

      {isViewer && (
        <p className="text-[11px] text-muted leading-relaxed">
          {t('family.readerHint')}{' '}
          <a href={driveUrl} target="_blank" rel="noopener noreferrer" className="font-bold text-brand-ink underline">
            {t('family.openFolder')}
          </a>
        </p>
      )}

      {failed && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 space-y-2">
          <p className="text-xs font-semibold text-red-800">{t('family.leaveFailed')}</p>
          <a
            href={driveUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-ink underline"
          >
            <span>{t('family.openFolder')}</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      )}

      {confirming && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-center justify-between gap-3">
          <span className="text-xs font-semibold text-red-800">{t('family.leaveConfirm')}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirming(false)}
              disabled={leaving}
              className="px-3 py-1.5 rounded-xl bg-white text-xs font-semibold text-ink-soft border border-line-strong cursor-pointer"
            >
              {t('recipe.cancel')}
            </button>
            <button
              type="button"
              onClick={leave}
              disabled={leaving}
              className="px-3 py-1.5 rounded-xl bg-red-600 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
            >
              {t('family.leaveYes')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Family Sharing Modal (Google Drive Folder Permissions) */
export function FamilyShareModal({
  collaborators,
  folderId,
  canInvite,
  sharedFolders,
  onInvite,
  onRemove,
  onLeave,
  onSetHidden,
  onClose,
}: {
  collaborators: Collaborator[];
  folderId: string | null;
  canInvite: boolean;
  sharedFolders: SharedFolder[];
  onLeave: (folderId: string) => Promise<void>;
  onSetHidden: (folderId: string, hidden: boolean) => Promise<void>;
  onInvite: (email: string, role: 'writer' | 'reader') => Promise<void>;
  onRemove: (permissionId: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslate();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'writer' | 'reader'>('writer');
  const [submitting, setSubmitting] = useState(false);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setSubmitting(true);
    try {
      await onInvite(email.trim(), role);
      setEmail('');
    } finally {
      setSubmitting(false);
    }
  };

  const folderUrl = folderId
    ? `https://drive.google.com/drive/folders/${folderId}`
    : 'https://drive.google.com/drive/my-drive';

  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-end sm:items-center justify-center">
      <div className="w-full max-w-md max-h-[88vh] bg-surface rounded-t-3xl sm:rounded-3xl overflow-hidden flex flex-col shadow-xl">
        <div className="px-5 py-4 bg-white border-b border-line flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-brand" />
            <h2 className="font-extrabold text-base text-ink">{t('family.title')}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-surface-muted flex items-center justify-center text-ink-soft cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          {sharedFolders.length > 0 && (
            <div>
              <h3 className="text-xs font-bold text-muted uppercase tracking-wider mb-2.5">
                {t('family.sharedTitle', { count: sharedFolders.length })}
              </h3>
              <div className="space-y-2">
                {sharedFolders.map((folder) => (
                  <SharedFolderRow key={folder.id} folder={folder} onLeave={onLeave} onSetHidden={onSetHidden} />
                ))}
              </div>
            </div>
          )}

          <div className="p-4 rounded-2xl bg-brand-soft border border-brand-line">
            <p className="text-xs text-brand-ink leading-relaxed mb-3">
              {t('family.subtitle', { folder: FOLDER_NAME })}
            </p>
            <a
              href={folderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-brand-ink text-xs font-bold shadow-xs hover:bg-surface"
            >
              <FolderOpen className="w-3.5 h-3.5 text-brand" />
              <span>{t('family.openFolder')}</span>
              <ExternalLink className="w-3 h-3 opacity-70" />
            </a>
          </div>

          {!canInvite && <p className="text-xs text-muted leading-relaxed">{t('family.cannotInvite')}</p>}

          {/* Invite Form */}
          <form onSubmit={handleInvite} className={canInvite ? 'space-y-2.5' : 'hidden'}>
            <label className="block text-xs font-bold text-ink-soft">{t('family.inviteLabel')}</label>
            <div className="flex gap-2">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t('family.invitePlaceholder')}
                className="flex-1 px-3.5 py-2.5 rounded-xl bg-white border border-line-strong text-sm focus:outline-none focus:ring-2 focus:ring-brand"
              />
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as 'writer' | 'reader')}
                className="px-2.5 py-2.5 rounded-xl bg-white border border-line-strong text-xs font-semibold text-ink focus:outline-none"
              >
                <option value="writer">{t('family.role.writer')}</option>
                <option value="reader">{t('family.role.reader')}</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <UserPlus className="w-4 h-4" />
              <span>{t('family.inviteBtn')}</span>
            </button>
          </form>

          {/* Collaborators List */}
          <div>
            <h3 className="text-xs font-bold text-muted uppercase tracking-wider mb-2.5">
              {t('family.membersTitle', { count: collaborators.length })}
            </h3>
            <div className="space-y-2">
              {collaborators.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between p-3 rounded-2xl bg-white border border-line"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-brand-soft text-brand-ink font-extrabold text-xs flex items-center justify-center shrink-0">
                      {(c.displayName || c.email).slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-ink truncate">{c.displayName}</p>
                      <p className="text-xs text-muted truncate">{c.email}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {c.role === 'owner' ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface-muted text-[11px] font-semibold text-muted">
                        <Shield className="w-3 h-3" /> {t('family.owner')}
                      </span>
                    ) : (
                      <>
                        <span className="px-2 py-0.5 rounded-full bg-brand-soft text-[11px] font-semibold text-brand">
                          {c.role === 'writer' ? t('family.role.writer') : t('family.role.reader')}
                        </span>
                        <button
                          type="button"
                          onClick={() => onRemove(c.id)}
                          className="p-1.5 rounded-lg text-subtle hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                          title={t('family.remove')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
