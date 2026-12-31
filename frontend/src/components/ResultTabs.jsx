import { useEffect, useRef } from 'react';
import { AnimatePresence, motion as Motion } from 'motion/react';

const EASE_OUT = [0.16, 1, 0.3, 1];

/**
 * Modular sliding-panel tab bar (Tools | Bit planes | Hex | Files).
 * Supports arrow keys, Home/End, 1-4 hotkeys, and animated Motion transitions
 * that automatically respect prefers-reduced-motion via MotionConfig.
 */
export default function ResultTabs({
  tabs,
  activeTab,
  onSelectTab,
  panels,
  ariaLabel = 'Analysis result views',
}) {
  const tabRefs = useRef([]);

  useEffect(() => {
    const handleGlobalKey = (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      ) {
        return;
      }
      const digit = Number(event.key);
      if (Number.isInteger(digit) && digit >= 1 && digit <= tabs.length) {
        event.preventDefault();
        const nextTab = tabs[digit - 1];
        if (nextTab) {
          onSelectTab(nextTab.id);
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKey);
    return () => window.removeEventListener('keydown', handleGlobalKey);
  }, [onSelectTab, tabs]);

  const handleKeyDown = (event, index) => {
    let nextIndex = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % tabs.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + tabs.length) % tabs.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = tabs.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = tabs[nextIndex];
    if (nextTab) {
      onSelectTab(nextTab.id);
      tabRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div
          role="tablist"
          aria-label={ariaLabel}
          className="result-surface result-tabs-scroll relative inline-flex max-w-full gap-0.5 overflow-x-auto rounded-[12px] bg-paper-raised p-1"
        >
          {tabs.map((tab, index) => {
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                id={`result-tab-${tab.id}`}
                role="tab"
                type="button"
                aria-selected={isSelected}
                aria-controls={`result-panel-${tab.id}`}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => onSelectTab(tab.id)}
                onKeyDown={(e) => handleKeyDown(e, index)}
                className={`relative z-10 inline-flex h-[38px] shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[9px] px-3 text-[13.5px] font-[550] transition-colors focus-visible:outline-2 focus-visible:outline-crimson sm:px-3.5 sm:text-[14.5px] ${
                  isSelected ? 'text-ink' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {isSelected && (
                  <Motion.span
                    layoutId="result-tab-indicator"
                    aria-hidden="true"
                    transition={{ duration: 0.36, ease: EASE_OUT }}
                    className="result-tab-indicator absolute inset-0 -z-10 rounded-[9px]"
                  />
                )}
                <span>{tab.label}</span>
                {tab.count != null && (
                  <span
                    className={`result-mono-data text-xs font-semibold ${
                      isSelected ? 'text-crimson' : 'text-ink-muted'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <span className="ml-auto hidden items-center gap-1.5 text-[13px] text-ink-muted md:flex">
          <span>Switch views</span>
          {tabs.map((_, idx) => (
            <kbd
              key={idx}
              className="result-mono-data result-surface inline-grid h-[22px] min-w-[22px] place-items-center rounded-[6px] bg-paper-high px-1.5 text-[11.5px] font-medium text-ink-muted"
            >
              {idx + 1}
            </kbd>
          ))}
        </span>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <Motion.div
          key={activeTab}
          id={`result-panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`result-tab-${activeTab}`}
          initial={{ opacity: 0, x: 16 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -12 }}
          transition={{ duration: 0.24, ease: EASE_OUT }}
          className="min-w-0"
        >
          {panels[activeTab] ?? null}
        </Motion.div>
      </AnimatePresence>
    </div>
  );
}
