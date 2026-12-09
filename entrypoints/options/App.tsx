import { useEffect, useMemo, useState } from 'react';
import {
  fetchAvailableModels,
  getCloudSummaryErrorMessage,
  type AvailableAiModel,
} from '@/lib/cloud-summarizer';
import { languageLabel, REPLY_LANGUAGES } from '@/lib/languages';
import {
  DEFAULT_AI_MODEL_ID,
  DEFAULT_REPLY_LANGUAGE,
  getReplyLanguage,
  getSelectedAiModel,
  setReplyLanguage as storeReplyLanguage,
  setSelectedAiModel,
} from '@/lib/settings';
import { localizeMessage, uiText } from '@/lib/ui-text';
import './App.css';

export function OptionsApp() {
  const [language, setLanguage] = useState(DEFAULT_REPLY_LANGUAGE);
  const [modelId, setModelId] = useState(DEFAULT_AI_MODEL_ID);
  const [defaultModel, setDefaultModel] = useState(DEFAULT_AI_MODEL_ID);
  const [models, setModels] = useState<AvailableAiModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);

  const copy = useMemo(() => uiText(language), [language]);

  const loadModels = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchAvailableModels();
      setModels(result.models);
      setDefaultModel(result.defaultModel || DEFAULT_AI_MODEL_ID);
      const selected = await getSelectedAiModel();
      const availableIds = new Set(result.models.map((model) => model.id));
      if (availableIds.has(selected)) {
        setModelId(selected);
      } else if (availableIds.has(result.defaultModel)) {
        setModelId(result.defaultModel);
        await setSelectedAiModel(result.defaultModel);
      } else if (result.models[0]) {
        setModelId(result.models[0].id);
        await setSelectedAiModel(result.models[0].id);
      } else {
        setModelId(DEFAULT_AI_MODEL_ID);
      }
    } catch (loadError) {
      setError(localizeMessage(getCloudSummaryErrorMessage(loadError), copy));
      setModels([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void (async () => {
      const replyLanguage = await getReplyLanguage();
      setLanguage(replyLanguage);
    })();
  }, []);

  useEffect(() => {
    void loadModels();
    // Reload when the options language is known so error strings localize.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  const flashSaved = () => {
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1_400);
  };

  return (
    <div className="options-shell" lang={language}>
      <header className="options-header">
        <div className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path d="M20 2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h4l4 4 4-4h4c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-2 12H6v-2h12v2zm0-3H6V9h12v2zm0-3H6V6h12v2z" />
          </svg>
        </div>
        <div>
          <p className="options-kicker">{copy.brandKicker}</p>
          <h1>{copy.settingsTitle}</h1>
        </div>
        {savedFlash && <span className="saved-pill">{copy.settingsSaved}</span>}
      </header>

      <main className="options-main">
        <p className="options-intro">{copy.settingsIntro}</p>

        <section className="options-section">
          <label className="field-label" htmlFor="reply-language">
            {copy.settingsLanguageLabel}
          </label>
          <select
            id="reply-language"
            value={language}
            onChange={(event) => {
              const next = event.target.value;
              setLanguage(next);
              void storeReplyLanguage(next);
              flashSaved();
            }}
          >
            {[...REPLY_LANGUAGES]
              .sort((first, second) =>
                first.label.localeCompare(second.label, 'en', { sensitivity: 'base' }),
              )
              .map((item) => (
                <option key={item.code} value={item.code}>
                  {languageLabel(item.code)}
                </option>
              ))}
          </select>
        </section>

        <section className="options-section">
          <div className="field-heading">
            <label className="field-label" htmlFor="ai-model">
              {copy.settingsModelLabel}
            </label>
            <button
              type="button"
              className="ghost-button"
              onClick={() => void loadModels()}
              disabled={loading}
            >
              {copy.settingsReloadModels}
            </button>
          </div>
          <p className="field-hint">{copy.settingsModelHint}</p>

          {loading ? (
            <p className="status-line">{copy.settingsLoadingModels}</p>
          ) : error ? (
            <p className="status-line is-error">
              {copy.settingsModelsError} {error}
            </p>
          ) : models.length === 0 ? (
            <p className="status-line is-error">{copy.settingsNoModels}</p>
          ) : (
            <div className="model-list" role="radiogroup" aria-label={copy.settingsModelLabel}>
              {models.map((model) => {
                const selected = model.id === modelId;
                return (
                  <label
                    key={model.id}
                    className={`model-option${selected ? ' is-selected' : ''}`}
                  >
                    <input
                      type="radio"
                      name="ai-model"
                      value={model.id}
                      checked={selected}
                      onChange={() => {
                        setModelId(model.id);
                        void setSelectedAiModel(model.id);
                        flashSaved();
                      }}
                    />
                    <span className="model-copy">
                      <span className="model-label">
                        {model.label}
                        {model.id === defaultModel ? ' · default' : ''}
                      </span>
                      <span className="model-description">{model.description}</span>
                      <span className="model-id">{model.id}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
