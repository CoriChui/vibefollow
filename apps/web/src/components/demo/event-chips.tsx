import { useState } from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { DemoEvent } from '@/lib/demo-client';

// Default trigger rule for user-created custom events.
// Must be a valid backend TriggerRule enum value.
const CUSTOM_TRIGGER_RULE = 'custom_segment' as const;

interface EventChipsProps {
  events: DemoEvent[];
  selected: string | null;
  onSelect: (key: string) => void;
  onChange: (events: DemoEvent[]) => void;
}

interface EditState {
  key: string;
  label: string;
}

export function EventChips({ events, selected, onSelect, onChange }: EventChipsProps) {
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editState, setEditState] = useState<EditState | null>(null);
  const [addingNew, setAddingNew] = useState(false);
  const [newLabel, setNewLabel] = useState('');

  function handleStartEdit(evt: DemoEvent) {
    setEditingKey(evt.key);
    setEditState({ key: evt.key, label: evt.label });
  }

  function handleSaveEdit() {
    if (!editState || !editingKey) return;
    const label = editState.label.trim();
    if (!label) return;
    // Preserve the original triggerRule — only the label is editable
    onChange(
      events.map((e) =>
        e.key === editingKey ? { key: editingKey, label, triggerRule: e.triggerRule } : e,
      ),
    );
    setEditingKey(null);
    setEditState(null);
  }

  function handleCancelEdit() {
    setEditingKey(null);
    setEditState(null);
  }

  function handleRemove(key: string) {
    const next = events.filter((e) => e.key !== key);
    onChange(next);
    if (selected === key && next.length > 0) {
      onSelect(next[0].key);
    }
  }

  function handleStartAdd() {
    setAddingNew(true);
    setNewLabel('');
  }

  function handleSaveAdd() {
    const label = newLabel.trim();
    if (!label) return;
    const key = `custom_${Date.now()}`;
    const evt: DemoEvent = { key, label, triggerRule: CUSTOM_TRIGGER_RULE };
    const next = [...events, evt];
    onChange(next);
    onSelect(key);
    setAddingNew(false);
    setNewLabel('');
  }

  function handleCancelAdd() {
    setAddingNew(false);
    setNewLabel('');
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2" role="list" aria-label="Demo events">
        {events.map((evt) =>
          editingKey === evt.key ? (
            <div
              key={evt.key}
              className="flex items-center gap-2 rounded-pill border-[1.5px] border-orange px-3 py-1.5 bg-cream-warm"
              role="listitem"
            >
              <Input
                aria-label="Event label"
                value={editState?.label ?? ''}
                onChange={(e) => setEditState((s) => (s ? { ...s, label: e.target.value } : s))}
                className="h-7 w-32 text-xs px-2"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveEdit();
                  if (e.key === 'Escape') handleCancelEdit();
                }}
              />
              <Button size="sm" variant="primary" onClick={handleSaveEdit}>
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={handleCancelEdit}>
                Cancel
              </Button>
            </div>
          ) : (
            <div
              key={evt.key}
              role="listitem"
              className={cn(
                'group flex items-center gap-1.5 rounded-pill border-[1.5px] px-3 py-1.5 text-sm font-medium cursor-pointer transition-colors select-none',
                selected === evt.key
                  ? 'border-charcoal bg-charcoal text-cream'
                  : 'border-charcoal bg-cream text-charcoal hover:bg-cream-deep',
              )}
              onClick={() => onSelect(evt.key)}
            >
              <span>{evt.label}</span>
              <button
                type="button"
                aria-label={`Edit ${evt.label}`}
                className={cn(
                  'ml-0.5 opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity text-xs leading-none',
                  selected === evt.key ? 'text-cream' : 'text-charcoal',
                )}
                onClick={(e) => {
                  e.stopPropagation();
                  handleStartEdit(evt);
                }}
              >
                ✎
              </button>
              {events.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remove ${evt.label}`}
                  className={cn(
                    'opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity text-xs leading-none',
                    selected === evt.key ? 'text-cream' : 'text-charcoal',
                  )}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleRemove(evt.key);
                  }}
                >
                  ×
                </button>
              )}
            </div>
          ),
        )}

        {addingNew ? (
          <div className="flex items-center gap-2 rounded-pill border-[1.5px] border-orange px-3 py-1.5 bg-cream-warm">
            <Input
              aria-label="New event label"
              placeholder="Event name"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              className="h-7 w-32 text-xs px-2"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveAdd();
                if (e.key === 'Escape') handleCancelAdd();
              }}
            />
            <Button size="sm" variant="primary" onClick={handleSaveAdd}>
              Add
            </Button>
            <Button size="sm" variant="ghost" onClick={handleCancelAdd}>
              Cancel
            </Button>
          </div>
        ) : (
          <button
            type="button"
            aria-label="Add event"
            onClick={handleStartAdd}
            className="flex items-center gap-1 rounded-pill border-[1.5px] border-dashed border-charcoal-soft px-3 py-1.5 text-sm text-charcoal-soft hover:border-charcoal hover:text-charcoal transition-colors"
          >
            <span aria-hidden="true">+</span>
            <span>Add event</span>
          </button>
        )}
      </div>
    </div>
  );
}
