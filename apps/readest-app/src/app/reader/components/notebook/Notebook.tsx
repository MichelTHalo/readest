import clsx from 'clsx';
import dynamic from 'next/dynamic';
import React, { useCallback, useEffect, useState } from 'react';

import { useSettingsStore } from '@/store/settingsStore';
import { useBookDataStore, useBookData, useBookConfig } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { NotebookTab, useNotebookStore } from '@/store/notebookStore';
import { useAIChatStore } from '@/store/aiChatStore';
import { useTranslation } from '@/hooks/useTranslation';
import { useThemeStore } from '@/store/themeStore';
import { useEnv } from '@/context/EnvContext';
import { useSwipeToDismiss } from '@/hooks/useSwipeToDismiss';
import { usePanelResize } from '@/hooks/usePanelResize';
import { eventDispatcher } from '@/utils/event';
import { BookNote } from '@/types/book';
import { getBookDirFromLanguage } from '@/utils/book';
import { getDirFromUILanguage } from '@/utils/rtl';
import { getPanelHorizontalInsetStyle, getPanelTopInset } from '@/utils/insets';
import { nextBooknoteStamp } from '@/utils/booknoteStamp';
import { Overlay } from '@/components/Overlay';
import { saveSysSettings } from '@/helpers/settings';
import useShortcuts from '@/hooks/useShortcuts';
import {
  flushNotebookDocument,
  useNotebookDocumentCoordinator,
} from '../../hooks/useNotebookDocumentCoordinator';
import AIAssistant from './AIAssistant';
import DictionaryView from './DictionaryView';
import NotebookHeader from './Header';
import NotebookEditor from './NotebookEditor';
import NotebookTabNavigation from './NotebookTabNavigation';

const XRayView = dynamic(() => import('./XRayView'), { ssr: false });

const MIN_NOTEBOOK_WIDTH = 0.15;
const MAX_NOTEBOOK_WIDTH = 0.45;

const Notebook: React.FC = () => {
  const _ = useTranslation();
  const { envConfig, appService } = useEnv();
  const { settings } = useSettingsStore();
  const { updateAppTheme, safeAreaInsets, systemUIVisible, statusBarHeight, isIPhoneDuo } =
    useThemeStore();
  const { sideBarBookKey, setSideBarVisible, setSearchBarVisible, clearBooknotesNav } =
    useSidebarStore();
  const {
    notebookWidth,
    isNotebookVisible,
    isNotebookPinned,
    isVoiceDockActive,
    notebookActiveTab,
    getNotebookWidth,
    setNotebookWidth,
    setNotebookVisible,
    setNotebookPin,
    toggleNotebookPin,
    setNotebookActiveTab,
  } = useNotebookStore();
  const getConfig = useBookDataStore((s) => s.getConfig);
  const setConfig = useBookDataStore((s) => s.setConfig);
  const updateBooknotes = useBookDataStore((s) => s.updateBooknotes);
  const saveConfig = useBookDataStore((s) => s.saveConfig);
  const { getViewSettings } = useReaderStore();
  const { activeConversationId } = useAIChatStore();

  useNotebookDocumentCoordinator(sideBarBookKey);

  // As the sidebar decides it: a sheet on a phone-width window, and on a
  // tablet a panel that can pin beside the page (#7730).
  const isMobile = window.innerWidth < 640;
  const [isFullHeightInMobile, setIsFullHeightInMobile] = useState(isMobile);
  // Mobile AI conversations open as a resizable bottom panel, leaving the
  // document visible and interactive above it. Other notebook tabs retain
  // Readest's original full-screen sheet behavior.
  const [aiPanelPercent, setAiPanelPercent] = useState(55);
  const isCompactAiPanel = isMobile && notebookActiveTab === 'ai' && !isNotebookPinned;
  const isVoiceDock = isCompactAiPanel && isVoiceDockActive;

  const startAiPanelResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isCompactAiPanel) return;
    event.preventDefault();
    const update = (pointer: PointerEvent) => {
      const percent = Math.round(((window.innerHeight - pointer.clientY) / window.innerHeight) * 100);
      setAiPanelPercent(Math.max(28, Math.min(90, percent)));
    };
    const stop = () => {
      window.removeEventListener('pointermove', update);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', update);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const hideNotebook = useCallback(() => {
    if (sideBarBookKey) void flushNotebookDocument(sideBarBookKey);
    setNotebookVisible(false);
    setIsFullHeightInMobile(isMobile);
  }, [isMobile, setNotebookVisible, sideBarBookKey]);

  const {
    panelRef: notebookRef,
    overlayRef,
    panelHeight: notebookHeight,
    handleVerticalDragStart,
  } = useSwipeToDismiss(hideNotebook, (data) => setIsFullHeightInMobile(data.clientY < 44));

  const handleHideNotebookShortcut = useCallback(() => {
    if (!isNotebookVisible || isNotebookPinned) return false;
    hideNotebook();
    return true;
  }, [hideNotebook, isNotebookPinned, isNotebookVisible]);

  useShortcuts({ onEscape: handleHideNotebookShortcut }, [handleHideNotebookShortcut]);

  const isEink =
    (sideBarBookKey ? getViewSettings(sideBarBookKey)?.isEink : undefined) ??
    settings.globalViewSettings?.isEink;

  useEffect(() => {
    if (isNotebookVisible) updateAppTheme(isEink ? 'base-100' : 'base-200');
  }, [isNotebookVisible, isEink, updateAppTheme]);

  // Only a visibility change resets the color: an e-ink change while hidden
  // must not repaint over an open sidebar.
  useEffect(() => {
    if (isNotebookVisible) {
      overlayRef.current = document.querySelector('.overlay') as HTMLDivElement | null;
    } else {
      updateAppTheme('base-100');
      overlayRef.current = null;
    }
  }, [isNotebookVisible, overlayRef, updateAppTheme]);

  useEffect(() => {
    setNotebookWidth(settings.globalReadSettings.notebookWidth);
    // As the sidebar does, a phone opens the book without the pinned panel over it.
    const pinned = !isMobile && settings.globalReadSettings.isNotebookPinned;
    setNotebookPin(pinned);
    setNotebookVisible(pinned);
    if (settings.globalReadSettings.notebookActiveTab) {
      setNotebookActiveTab(settings.globalReadSettings.notebookActiveTab);
    }
    // The settings store only hydrates the Notebook store when this panel mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onNavigate = () => {
      const current = useNotebookStore.getState();
      // Keep mobile AI discussion open while the reader changes pages.
      // Other Notebook tabs retain Readest's original dismiss-on-navigate behavior.
      if (!current.isNotebookPinned && current.notebookActiveTab !== 'ai') hideNotebook();
    };
    eventDispatcher.on('navigate', onNavigate);
    return () => eventDispatcher.off('navigate', onNavigate);
  }, [hideNotebook]);

  const handleNotebookResize = (newWidth: string) => {
    setNotebookWidth(newWidth);
    settings.globalReadSettings.notebookWidth = newWidth;
  };

  const handleTogglePin = () => {
    toggleNotebookPin();
    // As the sidebar does: an unpinned Notebook would float over the page.
    if (isNotebookPinned) hideNotebook();
    const globalReadSettings = settings.globalReadSettings;
    saveSysSettings(envConfig, 'globalReadSettings', {
      ...globalReadSettings,
      isNotebookPinned: !isNotebookPinned,
    });
  };

  const handleTabChange = (tab: NotebookTab) => {
    setNotebookActiveTab(tab);
    saveSysSettings(envConfig, 'globalReadSettings', {
      ...settings.globalReadSettings,
      notebookActiveTab: tab,
    });
  };

  const handleOpenAnnotations = () => {
    if (!sideBarBookKey) return;
    setSearchBarVisible(false);
    clearBooknotesNav(sideBarBookKey);
    const config = getConfig(sideBarBookKey);
    if (config) {
      setConfig(sideBarBookKey, {
        viewSettings: { ...config.viewSettings, sideBarTab: 'annotations' },
      });
    }
    setSideBarVisible(true);
    if (isMobile) hideNotebook();
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('[data-annotations-heading]')?.focus();
    });
  };

  const handleDeleteExcerpt = (excerpt: BookNote) => {
    if (!sideBarBookKey) return;
    const config = getConfig(sideBarBookKey);
    if (!config?.booknotes) return;
    const booknotes = config.booknotes.map((note) =>
      note.id === excerpt.id && note.type === 'excerpt'
        ? { ...note, deletedAt: nextBooknoteStamp(note) }
        : note,
    );
    const updatedConfig = updateBooknotes(sideBarBookKey, booknotes);
    if (updatedConfig) void saveConfig(envConfig, sideBarBookKey, updatedConfig, settings);
  };

  const { handleResizeStart: handleDragStart, handleResizeKeyDown: handleDragKeyDown } =
    usePanelResize({
      side: 'end',
      minWidth: MIN_NOTEBOOK_WIDTH,
      maxWidth: MAX_NOTEBOOK_WIDTH,
      getWidth: getNotebookWidth,
      onResize: handleNotebookResize,
    });

  const bookData = useBookData(sideBarBookKey);
  const bookConfig = useBookConfig(sideBarBookKey);
  if (!sideBarBookKey) return null;
  const excerptNotes = (bookConfig?.booknotes ?? [])
    .filter((note) => note.type === 'excerpt' && note.text && !note.deletedAt)
    .sort((a, b) => a.createdAt - b.createdAt);
  const viewSettings = getViewSettings(sideBarBookKey);
  if (!bookData?.bookDoc) return null;
  const languageDir = getBookDirFromLanguage(bookData.bookDoc.metadata.language);
  // The panel takes the book's `dir`, but its screen edge follows the UI: the
  // right, or the left in an RTL UI.
  const uiRtl = getDirFromUILanguage() === 'rtl';

  return isNotebookVisible ? (
    <>
      {!isNotebookPinned && !isCompactAiPanel && (
        <Overlay
          className={clsx('z-[45]', viewSettings?.isEink ? '' : 'bg-black/50 sm:bg-black/20')}
          onDismiss={hideNotebook}
        />
      )}
      <div
        ref={notebookRef}
        className={clsx(
          'notebook-container flex min-w-60 select-none flex-col',
          uiRtl ? 'left-0' : 'right-0',
          isCompactAiPanel ? 'h-auto' : 'full-height',
          'font-sans text-base font-normal transition-[padding-top] duration-300 sm:text-sm',
          isCompactAiPanel && 'rounded-t-2xl border-t border-base-content/10',
          isVoiceDock && 'rounded-2xl border border-base-content/15',
          viewSettings?.isEink ? 'bg-base-100' : 'bg-base-200',
          appService?.hasRoundedWindow && 'rounded-window-top-right rounded-window-bottom-right',
          isNotebookPinned ? 'z-20' : 'z-[45] shadow-2xl',
          // Physical edge: the rule faces the page whatever the book's `dir`.
          viewSettings?.isEink && clsx('border-base-content', uiRtl ? 'border-r' : 'border-l'),
        )}
        role='group'
        aria-label={_('Notebook')}
        dir={viewSettings?.rtl && languageDir === 'rtl' ? 'rtl' : 'ltr'}
        style={{
          width: isVoiceDock ? 'calc(100% - 32px)' : isMobile ? '100%' : notebookWidth,
          maxWidth: isVoiceDock ? '400px' : isMobile ? '100%' : `${MAX_NOTEBOOK_WIDTH * 100}%`,
          position: isMobile ? 'fixed' : isNotebookPinned ? 'relative' : 'absolute',
          ...(isVoiceDock ? {
            height: '164px',
            minHeight: '164px',
            maxHeight: '164px',
            bottom: 'calc(4.5rem + env(safe-area-inset-bottom, 0px))',
            top: 'auto',
            right: '16px',
            left: 'auto',
            overflow: 'hidden' as const,
          } : isCompactAiPanel ? {
            height: `${aiPanelPercent}dvh`,
            minHeight: '28dvh',
            maxHeight: '90dvh',
            bottom: 0,
            top: 'auto',
            overflow: 'hidden' as const,
          } : {}),
          paddingTop: `${isCompactAiPanel ? 0 : getPanelTopInset({
            isMobile,
            isFullHeightInMobile,
            systemUIVisible,
            statusBarHeight,
            safeAreaInsets,
          })}px`,
          // iPhone Duo's status-bar strip reports as a large left/right inset
          // (#6307). A side panel is only padded on its screen edge.
          ...getPanelHorizontalInsetStyle(
            safeAreaInsets,
            isIPhoneDuo,
            isMobile,
            uiRtl ? 'left' : 'right',
          ),
        }}
      >
        <style jsx>{`
          @media (max-width: 640px) {
            .notebook-container {
              border-top-left-radius: 16px;
              border-top-right-radius: 16px;
            }
          }
        `}</style>
        <div
          className={clsx(
            'drag-bar absolute top-0 h-full w-0.5 cursor-col-resize bg-transparent p-2',
            uiRtl ? '-right-2' : '-left-2',
            isMobile && 'hidden',
          )}
          role='slider'
          tabIndex={0}
          aria-label={_('Resize Notebook')}
          aria-orientation='horizontal'
          aria-valuenow={parseFloat(notebookWidth)}
          onMouseDown={handleDragStart}
          onTouchStart={handleDragStart}
          onKeyDown={handleDragKeyDown}
        />
        <div className='shrink-0'>
          {isVoiceDock ? null : isCompactAiPanel ? (
            <div className='flex h-7 shrink-0 items-center justify-between px-3'>
              <div
                role='slider'
                tabIndex={0}
                aria-label='Resize AI conversation'
                aria-orientation='vertical'
                aria-valuemin={28}
                aria-valuemax={90}
                aria-valuenow={aiPanelPercent}
                className='flex h-full flex-1 touch-none cursor-row-resize items-center justify-center'
                onPointerDown={startAiPanelResize}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp') setAiPanelPercent((n) => Math.min(90, n + 5));
                  if (e.key === 'ArrowDown') setAiPanelPercent((n) => Math.max(28, n - 5));
                }}
              >
                <div className='bg-base-content/50 h-1 w-10 rounded-full' />
              </div>
              <div className='flex gap-1 text-[10px]'>
                <button type='button' className='btn btn-ghost btn-xs' onClick={() => setAiPanelPercent(38)}>Small</button>
                <button type='button' className='btn btn-ghost btn-xs' onClick={() => setAiPanelPercent(60)}>Medium</button>
                <button type='button' className='btn btn-ghost btn-xs' onClick={() => setAiPanelPercent(88)}>Large</button>
              </div>
            </div>
          ) : isMobile ? (
            <div
              role='slider'
              tabIndex={0}
              aria-label={_('Resize Notebook')}
              aria-orientation='vertical'
              aria-valuenow={notebookHeight.current}
              className='drag-handle flex h-6 max-h-6 min-h-6 w-full cursor-row-resize items-center justify-center'
              onMouseDown={handleVerticalDragStart}
              onTouchStart={handleVerticalDragStart}
            >
              <div className='bg-base-content/50 h-1 w-10 rounded-full' />
            </div>
          ) : null}
          {!isVoiceDock && (
            <NotebookHeader
              bookKey={sideBarBookKey}
              activeTab={notebookActiveTab}
              isPinned={isNotebookPinned}
              isFullScreenMobile={isMobile && isFullHeightInMobile && !isCompactAiPanel}
              handleClose={hideNotebook}
              handleTogglePin={handleTogglePin}
            />
          )}
        </div>
        {notebookActiveTab === 'ai' ? (
          <div className='flex min-h-0 flex-1 flex-col'>
            <AIAssistant key={activeConversationId ?? 'new'} bookKey={sideBarBookKey} />
          </div>
        ) : notebookActiveTab === 'dictionary' ? (
          <DictionaryView />
        ) : notebookActiveTab === 'xray' ? (
          <XRayView key={sideBarBookKey} bookKey={sideBarBookKey} />
        ) : (
          <NotebookEditor
            bookKey={sideBarBookKey}
            handleOpenAnnotations={handleOpenAnnotations}
            excerpts={excerptNotes}
            onDeleteExcerpt={handleDeleteExcerpt}
          />
        )}
        {!isVoiceDock && (
          <div
            className='shrink-0'
            style={{ paddingBottom: `${(safeAreaInsets?.bottom || 0) / 2}px` }}
          >
            <NotebookTabNavigation activeTab={notebookActiveTab} onTabChange={handleTabChange} />
          </div>
        )}
      </div>
    </>
  ) : null;
};

export default Notebook;
