import { Button } from "@/components/ui/button";
import { rememberLang } from "@/lib/langCookie";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog-fix";
import {
    HoverCard,
    HoverCardContent,
    HoverCardTrigger,
} from "@/components/ui/hover-card";
import { alertDialogStore, codeStore, settingsPanelStore } from "@/store/atom";
import {
    compilerChoiceStore,
    compilerModeStore,
    defCodeStore,
    editorFontSizeStore,
    editorTabSizeStore,
    languageFeaturesStore,
    timeLimitStore,
    useResetSettingsAtoms,
    COMPILER_MODES,
    type CompilerMode,
} from "@/store/configStore";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { privacyMode, setPrivacyMode } from "@/lib/privacy";
import { track } from "@/lib/productEvents";
import { MAX_TIMEOUT_S, NO_TIME_LIMIT } from "@/config/runLimits";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { addAlert, UNDO_ALERT_MS } from "@/lib/alert";
import {
    Field,
    FieldContent,
    FieldDescription,
    FieldGroup,
    FieldLabel,
    FieldSet,
} from "@/components/ui/field";
import {
    Combobox,
    ComboboxContent,
    ComboboxEmpty,
    ComboboxInput,
    ComboboxItem,
    ComboboxList,
} from "@/components/ui/combobox-fix";
import { useTranslation } from "react-i18next";
import React, { useEffect, useRef, useState } from "react";
import { ButtonGroup } from "./ui/button-group";
import {
    CircleQuestionMarkIcon,
    FileCodeIcon,
    ListRestart,
    ListRestartIcon,
    MinusIcon,
    PlusIcon,
} from "lucide-react";
import { EzIconMotion } from "./IconMotion";
import { codeFormatStyle } from "@/store/configStore";
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectLabel,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { CppVersionSelect } from "@/components/header/cppVersionSelect";
import { BetaBadge } from "@/components/BetaBadge";
import {
    browserCompilerAvailableStore,
    deviceCanCompile,
    startBrowserCompilerDownload,
} from "@/service/build";
import {
    DOWNLOADED,
    NOT_DOWNLOADED,
    browserCompilerProgressStore,
} from "@/service/browserBuild";
import {
    downloadLanguageServiceAnyway,
    languageFeaturesOnStore,
    languageServiceAvailableStore,
    languageServiceStatusStore,
    retryLanguageService,
} from "@/service/languageService";

interface SettingsProps {
    allLangs: Record<string, string>;
}

type SettingType =
    "Select" | "Number" | "Button" | "Custom" | "NumberWithButtons";

interface ValueFieldProps<V> {
    value: V;
    setValue: (value: V) => void;
}

interface BaseSettingsField<T extends SettingType> {
    type: T;
    label: string;
    hoverDetail?: React.ReactNode;
    description?: React.ReactNode;
}

interface SelectField
    extends BaseSettingsField<"Select">, ValueFieldProps<string> {}

interface NumberField
    extends BaseSettingsField<"Number">, ValueFieldProps<number> {
    max?: number;
    min?: number;
    step?: number;
    allowZero?: boolean;
}

interface NumberWithButtonsField extends Omit<NumberField, "type"> {
    type: "NumberWithButtons";
    max?: number;
    min?: number;
    step?: number;
    withButtons?: boolean;
    decreaseButtonAriaLabel?: string;
    increaseButtonAriaLabel?: string;
}

interface CustomField extends BaseSettingsField<"Custom"> {
    render: () => React.ReactNode;
}

interface ButtonField extends BaseSettingsField<"Button"> {
    onClick?: () => void;
    icon?: React.ReactNode;
    disabled?: boolean;
    buttonText?: string;
}

type SettingsField =
    | SelectField
    | NumberField
    | ButtonField
    | CustomField
    | NumberWithButtonsField;

function NumberFieldTemplate({ field }: { field: NumberField }) {
    const { value, setValue } = field;
    const step = field.step ?? 1;
    const min = field.min ?? -Infinity;
    const max = field.max ?? Infinity;
    const [valueDraft, setValueDraft] = React.useState(String(value));
    useEffect(() => {
        setValueDraft(String(value));
    }, [value]);

    function parseDarftValue(value: unknown): number | null {
        const n = typeof value === "string" ? Number(value.trim()) : value;
        if (typeof n !== "number" || !(n % step == 0)) return null;
        if (field.allowZero === false && n === 0) return null;
        return n >= min && n <= max ? n : null;
    }

    const commitValue = () => {
        if (valueDraft === String(value)) return;
        const parsedValue = parseDarftValue(valueDraft);
        if (parsedValue === null) {
            setValueDraft(String(value));
            return;
        }
        setValue(parsedValue);
    };
    return (
        <Input
            type="number"
            inputMode="numeric"
            min={min}
            step={step}
            max={max}
            className="w-20 shrink-0"
            value={valueDraft}
            onChange={(e) => setValueDraft(e.target.value)}
            onBlur={commitValue}
            onKeyDown={(e) => {
                if (e.key === "Enter") commitValue();
            }}
        />
    );
}

function NumberWithButtonsFieldTemplate({
    field,
}: {
    field: NumberWithButtonsField;
}) {
    const { value, setValue, label } = field;
    const min = field.min ?? -Infinity;
    const max = field.max ?? Infinity;
    const decreaseButtonAriaLabel = field.decreaseButtonAriaLabel ?? "Decrease";
    const increaseButtonAriaLabel = field.increaseButtonAriaLabel ?? "Increase";
    const step = field.step ?? 1;

    return (
        <ButtonGroup
            orientation="horizontal"
            aria-label={label}
            className="h-fit"
        >
            <Button
                variant="outline"
                size="icon"
                aria-label={decreaseButtonAriaLabel}
                onClick={() => setValue(Math.max(value - step, min))}
                disabled={value <= min}
            >
                <MinusIcon />
            </Button>
            <Button
                variant="outline"
                size="icon"
                aria-label={`${field.label}: ${field.value}`}
                className="bg-input/30! cursor-default"
            >
                {field.value}
            </Button>
            <Button
                variant="outline"
                size="icon"
                aria-label={increaseButtonAriaLabel}
                onClick={() => setValue(Math.min(value + step, max))}
                disabled={value >= max}
            >
                <PlusIcon />
            </Button>
        </ButtonGroup>
    );
}

function ButtonFieldTemplate({ field }: { field: ButtonField }) {
    return (
        <ButtonGroup
            orientation="horizontal"
            aria-label={field.label}
            className="h-fit"
        >
            <Button
                variant="outline"
                onClick={field.onClick}
                disabled={field.disabled}
            >
                {field.icon}
                {field.buttonText ?? field.label}
            </Button>
        </ButtonGroup>
    );
}

export function SettingFieldTemplate({ field }: { field: SettingsField }) {
    const { t } = useTranslation("editor");
    // Hover cards ignore touch, so a tap expands the detail under the field
    // instead. The card also opens on focus, which a tap gives the button.
    const [cardOpen, setCardOpen] = useState(false);
    const [detailExpanded, setDetailExpanded] = useState(false);
    const pointerType = useRef("");
    const touch = () =>
        pointerType.current === "touch" || pointerType.current === "pen";
    const row = (
        <Field orientation="horizontal" className="items-center!">
            <FieldContent>
                <div className="flex items-center space-x-1">
                    <FieldLabel>{field.label}</FieldLabel>
                    {field.hoverDetail && (
                        <HoverCard
                            openDelay={10}
                            closeDelay={100}
                            open={cardOpen}
                            onOpenChange={(open) =>
                                setCardOpen(open && !touch())
                            }
                        >
                            <HoverCardTrigger asChild>
                                <button
                                    type="button"
                                    aria-label={t("settings.moreInfo")}
                                    aria-expanded={detailExpanded}
                                    className="relative ml-1 inline-flex rounded-full outline-none after:absolute after:-inset-3 focus-visible:ring-2 focus-visible:ring-ring"
                                    onPointerEnter={(e) =>
                                        (pointerType.current = e.pointerType)
                                    }
                                    onPointerDown={(e) =>
                                        (pointerType.current = e.pointerType)
                                    }
                                    onClick={() => {
                                        if (touch())
                                            setDetailExpanded((p) => !p);
                                    }}
                                >
                                    <CircleQuestionMarkIcon className="size-4" />
                                </button>
                            </HoverCardTrigger>
                            <HoverCardContent className="text-xs">
                                {field.hoverDetail}
                            </HoverCardContent>
                        </HoverCard>
                    )}
                </div>
                <FieldDescription className="text-xs">
                    {field.description}
                </FieldDescription>
            </FieldContent>
            {field.type === "Custom" ? (
                field.render()
            ) : field.type === "NumberWithButtons" ? (
                <NumberWithButtonsFieldTemplate field={field} />
            ) : field.type === "Button" ? (
                <ButtonFieldTemplate field={field} />
            ) : field.type === "Number" ? (
                <NumberFieldTemplate field={field} />
            ) : null}
        </Field>
    );
    if (!field.hoverDetail || !detailExpanded) return row;
    return (
        <div className="flex flex-col gap-2">
            {row}
            <div className="rounded-md bg-muted/50 p-2.5 text-xs">
                {field.hoverDetail}
            </div>
        </div>
    );
}

function InlineAction({
    onClick,
    children,
}: {
    onClick: () => void;
    children: React.ReactNode;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            // Above the label's info button, whose touch area reaches here.
            className="relative z-10 ml-1 underline underline-offset-4 hover:text-primary focus-visible:text-primary focus-visible:outline-none"
        >
            {children}
        </button>
    );
}

function LanguageFeaturesStatus() {
    const { t } = useTranslation("editor");
    const status = useAtomValue(languageServiceStatusStore);
    const compilerProgress = useAtomValue(browserCompilerProgressStore);
    const choice = useAtomValue(languageFeaturesStore);
    const key = "settings.languageFeaturesStatus";
    switch (status.state) {
        case "off":
            // Off by default here: say why, so it does not look broken.
            return choice === null && !deviceCanCompile()
                ? t(`${key}.slowDevice`)
                : null;
        case "needsCompiler":
            if (compilerProgress === NOT_DOWNLOADED)
                return (
                    <>
                        {t(`${key}.needsCompiler`)}
                        <InlineAction
                            onClick={() => void startBrowserCompilerDownload()}
                        >
                            {t(`${key}.downloadCompiler`)}
                        </InlineAction>
                    </>
                );
            return (
                <span className="tabular-nums">
                    {t(`${key}.compilerDownloading`, {
                        progress: compilerProgress,
                    })}
                </span>
            );
        case "saveData":
            return (
                <>
                    {t(`${key}.saveData`)}
                    <InlineAction onClick={downloadLanguageServiceAnyway}>
                        {t(`${key}.download`)}
                    </InlineAction>
                </>
            );
        case "downloading":
            return (
                <span className="tabular-nums">
                    {status.total > 0
                        ? t(`${key}.downloading`, {
                              progress: Math.min(
                                  99,
                                  Math.floor(
                                      (status.loaded * 100) / status.total,
                                  ),
                              ),
                          })
                        : t(`${key}.downloadingSize`, {
                              size: (status.loaded / 2 ** 20).toFixed(1),
                          })}
                </span>
            );
        case "starting":
            return t(`${key}.starting`);
        case "ready":
            return t(`${key}.ready`);
        case "failed":
            return (
                <>
                    {t(`${key}.failed`)}
                    <InlineAction onClick={retryLanguageService}>
                        {t(`${key}.retry`)}
                    </InlineAction>
                </>
            );
    }
}

export function Settings({ allLangs }: SettingsProps) {
    const [open, setOpen] = useAtom(settingsPanelStore);
    const inputRef = useRef<HTMLInputElement>(null);
    const { t, i18n } = useTranslation("editor");
    const [fontSize, setFontSize] = useAtom(editorFontSizeStore);
    const [defCode, setDefCode] = useAtom(defCodeStore);
    const [code, setCode] = useAtom(codeStore);
    const [tabSize, setTabSize] = useAtom(editorTabSizeStore);
    const [timeLimit, setTimeLimit] = useAtom(timeLimitStore);
    const [compilerMode, setCompilerMode] = useAtom(compilerModeStore);
    const downloadProgress = useAtomValue(browserCompilerProgressStore);
    const compilerAvailable = useAtomValue(browserCompilerAvailableStore);
    const languageServiceAvailable = useAtomValue(
        languageServiceAvailableStore,
    );
    const setLanguageFeatures = useSetAtom(languageFeaturesStore);
    const languageFeaturesOn = useAtomValue(languageFeaturesOnStore);
    const store = useStore();
    const resetSettingsAtoms = useResetSettingsAtoms();
    const [resetTimes, setResetTimes] = useState(0);
    const [setCodeTimes, setSetCodeTimes] = useState(0);
    const setAlertDialog = useSetAtom(alertDialogStore);

    // Applied by a reload, so a dialog says so first.
    const confirmPrivacyMode = (on: boolean) => {
        const key = on ? "enable" : "disable";
        if (on) track("privacy_mode_dialog_opened", {});
        setAlertDialog({
            title: t(`privacy.${key}Title`),
            description: t(`privacy.${key}Description`),
            actions: [
                {
                    text: t("privacy.reload"),
                    autoFocus: true,
                    onClick: () => {
                        if (!setPrivacyMode(on))
                            addAlert({
                                title: t("privacy.saveFailedTitle"),
                                description: t("privacy.saveFailed"),
                                variant: "destructive",
                            });
                    },
                },
            ],
        });
    };

    const matchedLang =
        Object.keys(allLangs).find(
            (code: string) => allLangs[code] === i18n.language,
        ) || null;

    const [localLang, setLocalLang] = useState<string | null>(matchedLang);
    const [comboOpen, setComboOpen] = useState(false);
    const [formatStyle, setFormatStyle] = useAtom(codeFormatStyle);
    useEffect(() => {
        setLocalLang(matchedLang);
    }, [matchedLang]);

    const handleLanguageChange = (newLang: string | null) => {
        if (newLang) {
            setLocalLang(newLang);
            const previous = i18n.language;
            i18n.changeLanguage(allLangs[newLang]);
            rememberLang(allLangs[newLang]);
            setComboOpen(false);
            track("setting_changed", {
                setting: "ui_language",
                value: allLangs[newLang],
                previous,
            });
        }
    };

    const [portalContainer, setPortalContainer] =
        React.useState<HTMLDivElement | null>(null);

    useEffect(() => {
        setTimeout(() => {
            inputRef.current?.setSelectionRange(-1, -1);
        }, 10);
    }, [open]);

    const SettingsFields: SettingsField[] = [
        {
            type: "Custom",
            label: t("settings.cppVersion"),
            render: () => <CppVersionSelect size={"default"} />,
        },
        ...(compilerAvailable
            ? [
                  {
                      type: "Custom" as const,
                      label: t("settings.compiler"),
                      description: privacyMode
                          ? t("privacy.compilerLocked")
                          : undefined,
                      hoverDetail: (
                          <div className="flex flex-col gap-2">
                              <p>{t("settings.compilerDesc")}</p>
                              <ul className="flex flex-col gap-1.5">
                                  {COMPILER_MODES.map((mode) => (
                                      <li key={mode}>
                                          <p className="flex items-center gap-1 font-medium">
                                              {t(
                                                  `settings.compilerMode.${mode}`,
                                              )}
                                              {mode !== "server" && (
                                                  <BetaBadge />
                                              )}
                                          </p>
                                          <p className="text-muted-foreground">
                                              {t(
                                                  `settings.compilerModeDesc.${mode}`,
                                              )}
                                              {mode === "browser" && (
                                                  // Its own line: languages differ in
                                                  // how sentences are joined.
                                                  <span className="block tabular-nums">
                                                      {downloadProgress ===
                                                      DOWNLOADED
                                                          ? t(
                                                                "settings.compilerDownload.downloaded",
                                                            )
                                                          : downloadProgress ===
                                                              NOT_DOWNLOADED
                                                            ? t(
                                                                  "settings.compilerDownload.notDownloaded",
                                                              )
                                                            : t(
                                                                  "settings.compilerDownload.downloading",
                                                                  {
                                                                      progress:
                                                                          downloadProgress,
                                                                  },
                                                              )}
                                                  </span>
                                              )}
                                          </p>
                                      </li>
                                  ))}
                              </ul>
                          </div>
                      ),
                      render: () => (
                          <Select
                              // Privacy mode compiles in the browser only.
                              value={privacyMode ? "browser" : compilerMode}
                              disabled={privacyMode}
                              onValueChange={(value) => {
                                  const mode = value as CompilerMode;
                                  setCompilerMode(mode);
                                  track("setting_changed", {
                                      setting: "compiler_mode",
                                      value: mode,
                                      previous: compilerMode,
                                  });
                                  if (
                                      mode === "browser" &&
                                      downloadProgress === NOT_DOWNLOADED
                                  )
                                      void startBrowserCompilerDownload();
                              }}
                          >
                              <SelectTrigger className="w-full max-w-48">
                                  <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                  <SelectGroup>
                                      <SelectLabel>
                                          {t("settings.compiler")}
                                      </SelectLabel>
                                      {COMPILER_MODES.map((mode) => (
                                          <SelectItem key={mode} value={mode}>
                                              {t(
                                                  `settings.compilerMode.${mode}`,
                                              )}
                                              {mode !== "server" && (
                                                  <BetaBadge className="ml-1" />
                                              )}
                                          </SelectItem>
                                      ))}
                                  </SelectGroup>
                              </SelectContent>
                          </Select>
                      ),
                  },
              ]
            : []),
        ...(languageServiceAvailable
            ? [
                  {
                      type: "Custom" as const,
                      label: t("settings.languageFeatures"),
                      description: <LanguageFeaturesStatus />,
                      hoverDetail: <p>{t("settings.languageFeaturesDesc")}</p>,
                      render: () => (
                          <Switch
                              checked={languageFeaturesOn}
                              onCheckedChange={(on: boolean) => {
                                  setLanguageFeatures(on);
                                  track("setting_changed", {
                                      setting: "language_features",
                                      value: on,
                                      previous: languageFeaturesOn,
                                  });
                              }}
                              aria-label={t("settings.languageFeatures")}
                          />
                      ),
                  },
              ]
            : []),
        {
            type: "Custom",
            label: t("privacy.label"),
            description: t("privacy.description"),
            hoverDetail: (
                <div className="flex flex-col gap-2">
                    <p>{t("privacy.detail")}</p>
                    <ul className="flex list-disc flex-col gap-1 pl-4">
                        {(
                            [
                                "telemetry",
                                "compiler",
                                "share",
                                "stats",
                                "csp",
                            ] as const
                        ).map((item) => (
                            <li key={item}>{t(`privacy.details.${item}`)}</li>
                        ))}
                    </ul>
                </div>
            ),
            render: () => (
                <Switch
                    checked={privacyMode}
                    onCheckedChange={confirmPrivacyMode}
                    aria-label={t("privacy.label")}
                />
            ),
        },
        {
            type: "Custom",
            label: t("settings.language"),
            render: () => (
                <Combobox
                    open={comboOpen}
                    onOpenChange={setComboOpen}
                    items={Object.keys(allLangs)}
                    onValueChange={handleLanguageChange}
                    value={localLang}
                >
                    <ComboboxInput
                        placeholder={t("settings.selectLanguage")}
                        autoFocus={false}
                        ref={inputRef}
                    />
                    <ComboboxContent container={portalContainer}>
                        <ComboboxEmpty>
                            {t("settings.noLanguage")}
                        </ComboboxEmpty>
                        <ComboboxList className="max-h-75 overflow-y-auto">
                            {(item) => (
                                <ComboboxItem
                                    key={item}
                                    value={item}
                                    autoFocus={false}
                                    onPointerDown={(e) => e.preventDefault()}
                                    onPointerUp={() =>
                                        handleLanguageChange(item)
                                    }
                                >
                                    {item}
                                </ComboboxItem>
                            )}
                        </ComboboxList>
                    </ComboboxContent>
                </Combobox>
            ),
        },
        {
            label: t("settings.fontSize"),
            type: "NumberWithButtons",
            value: fontSize,
            setValue: setFontSize,
            min: 5,
            max: 50,
            step: 1,
            decreaseButtonAriaLabel: t("settings.decreaseFontSize"),
            increaseButtonAriaLabel: t("settings.increaseFontSize"),
        },
        {
            label: t("settings.tabSize"),
            type: "NumberWithButtons",
            value: tabSize,
            setValue: setTabSize,
            min: 1,
            max: 50,
            step: 1,
            decreaseButtonAriaLabel: t("settings.decreaseTabSize"),
            increaseButtonAriaLabel: t("settings.increaseTabSize"),
        },
        {
            label: t("settings.timeLimit"),
            description: t("settings.timeLimitDesc"),
            type: "Number",
            min: NO_TIME_LIMIT,
            step: 1,
            value: timeLimit,
            setValue: (seconds: number) => {
                track("setting_changed", {
                    setting: "time_limit",
                    value: seconds,
                    previous: timeLimit,
                });
                setTimeLimit(seconds);
            },
            allowZero: false,
            max: MAX_TIMEOUT_S,
        },
        {
            label: t("settings.defaultCode"),
            type: "Button",
            description: t("settings.defaultCodeDesc"),
            buttonText: t("settings.defaultCodeBtn"),
            icon: <EzIconMotion icon1={FileCodeIcon} trigger={setCodeTimes} />,
            onClick: () => {
                const previous = defCode;
                setDefCode(code);
                setSetCodeTimes((p) => p + 1);
                addAlert({
                    title: t("settings.defaultCodeDoneTitle"),
                    icon: <FileCodeIcon className="w-4 h-4" />,
                    duration: UNDO_ALERT_MS,
                    action: {
                        text: t("headerActions.undo"),
                        onClick: () => store.set(defCodeStore, previous),
                    },
                });
            },
            disabled: code === defCode,
        },
        {
            label: t("settings.codeFormatStyle"),
            type: "Custom",
            description: t("settings.codeFormatStyleDesc"),
            render: () => (
                <Select
                    value={formatStyle}
                    onValueChange={(style) => {
                        track("setting_changed", {
                            setting: "format_style",
                            value: style,
                            previous: formatStyle,
                        });
                        setFormatStyle(style);
                    }}
                >
                    <SelectTrigger className="w-full max-w-30">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectGroup>
                            <SelectLabel>
                                {t("settings.codeFormatStyle")}
                            </SelectLabel>
                            {[
                                "LLVM",
                                "Google",
                                "Chromium",
                                "Mozilla",
                                "WebKit",
                                "Microsoft",
                                "GNU",
                            ].map((item) => (
                                <SelectItem key={item} value={item}>
                                    {item}
                                </SelectItem>
                            ))}
                        </SelectGroup>
                    </SelectContent>
                </Select>
            ),
        },
        {
            label: t("settings.resetSettings"),
            type: "Button",
            description: t("settings.resetSettingsDesc"),
            buttonText: t("settings.resetSettingsBtn"),
            icon: <EzIconMotion icon1={ListRestartIcon} trigger={resetTimes} />,
            onClick: () => {
                const snapshot = {
                    fontSize: store.get(editorFontSizeStore),
                    tabSize: store.get(editorTabSizeStore),
                    timeLimit: store.get(timeLimitStore),
                    compilerChoice: store.get(compilerChoiceStore),
                    languageFeatures: store.get(languageFeaturesStore),
                    defCode: store.get(defCodeStore),
                    formatStyle: store.get(codeFormatStyle),
                };
                resetSettingsAtoms();
                track("settings_reset", {});
                setResetTimes((p) => p + 1);
                addAlert({
                    title: t("settings.resetSettingsDoneTitle"),
                    icon: <ListRestartIcon className="w-4 h-4" />,
                    duration: UNDO_ALERT_MS,
                    action: {
                        text: t("headerActions.undo"),
                        onClick: () => {
                            store.set(editorFontSizeStore, snapshot.fontSize);
                            store.set(editorTabSizeStore, snapshot.tabSize);
                            store.set(timeLimitStore, snapshot.timeLimit);
                            store.set(
                                compilerChoiceStore,
                                snapshot.compilerChoice,
                            );
                            store.set(
                                languageFeaturesStore,
                                snapshot.languageFeatures,
                            );
                            store.set(defCodeStore, snapshot.defCode);
                            store.set(codeFormatStyle, snapshot.formatStyle);
                        },
                    },
                });
            },
        },
    ];

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className="max-w-120 w-[calc(100%-2rem)]">
                <DialogHeader>
                    <DialogTitle>{t("settings.title")}</DialogTitle>
                </DialogHeader>
                <FieldSet>
                    <FieldGroup>
                        {SettingsFields.map((field, index) => (
                            <SettingFieldTemplate key={index} field={field} />
                        ))}
                    </FieldGroup>
                </FieldSet>
                <div ref={setPortalContainer} className="absolute" />
            </DialogContent>
        </Dialog>
    );
}
