/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./style.css";

import { isPluginEnabled } from "@api/PluginManager";
import { definePluginSettings } from "@api/Settings";
import { Button } from "@components/Button";
import { ExpandableSection } from "@components/ExpandableCard";
import ErrorBoundary from "@components/ErrorBoundary";
import { Flex } from "@components/Flex";
import { Paragraph } from "@components/Paragraph";
import { Devs } from "@utils/constants";
import { classNameFactory } from "@utils/css";
import { Logger } from "@utils/Logger";
import { Queue } from "@utils/Queue";
import definePlugin, { OptionType } from "@utils/types";
import type { RunningGame, StatusSettings, UserStatus } from "@vencord/discord-types";
import { Checkbox, RunningGameStore, TextInput, Tooltip, useEffect, UserSettingsActionCreators, UserSettingsProtoStore, useState, useStateFromStores } from "@webpack/common";

const cl = classNameFactory("vc-autoDnd-");
const logger = new Logger("AutoDNDWhilePlaying");
const statusQueue = new Queue(1);

let gameStatus: UserStatus | null = null;
let statusOverride: { original: StatusSettings; applied: StatusSettings; } | null = null;

type GameRule = { name: string; enabled: boolean; };
type GameRules = Record<string, GameRule>;

function sameStatus(a: StatusSettings, b: StatusSettings) {
    return a?.status?.value === b?.status?.value
        && (a?.statusExpiresAtMs ?? "0") === (b?.statusExpiresAtMs ?? "0");
}

function handleUserSettingsChange() {
    if (statusOverride && !sameStatus(UserSettingsProtoStore.settings.status, statusOverride.applied)) {
        statusOverride = null;
    }
}

async function applyStatus(target: UserStatus | null) {
    if (target !== gameStatus) {
        return;
    }

    const current = UserSettingsProtoStore.settings.status;
    const previous = statusOverride;
    if (previous && !sameStatus(current, previous.applied)) {
        statusOverride = null;
        return;
    }

    if (!previous && (!target || current?.status?.value === "invisible")) {
        return;
    }

    if (target === current?.status?.value && current.statusExpiresAtMs === "0") {
        return;
    }

    try {
        const actions = UserSettingsActionCreators.PreloadedUserSettingsActionCreators;
        await actions.updateAsync("status", (status: StatusSettings) => {
            if (target !== gameStatus || previous !== statusOverride || !sameStatus(status, current)) {
                return false;
            }

            const original = previous?.original ?? { ...status };
            const expiresAt = Number(original.statusExpiresAtMs);
            const expired = expiresAt > 0 && expiresAt <= Date.now();
            if (target || expired) {
                status.status = { value: target ?? "online" };
                status.statusExpiresAtMs = "0";
                status.statusCreatedAtMs = { value: String(Date.now()) };
            } else {
                status.status = original.status;
                status.statusExpiresAtMs = original.statusExpiresAtMs;
                status.statusCreatedAtMs = original.statusCreatedAtMs;
            }

            statusOverride = target ? { original, applied: status } : null;
        }, 0); // INFREQUENT_USER_ACTION
    } catch (e) {
        if (sameStatus(UserSettingsProtoStore.settings.status, current)) {
            statusOverride = previous;
        }
        if (gameStatus === target) {
            gameStatus = statusOverride?.applied.status?.value ?? null;
        }
        logger.error("Failed to update status", e);
    }
}

function setGameStatus(target: UserStatus | null) {
    // Keep manual status changes until the game stops matching or the target changes.
    if (gameStatus === target) {
        return;
    }

    gameStatus = target;
    statusQueue.push(() => applyStatus(target));
}

function getGameKey(game: Pick<RunningGame, "id" | "exePath" | "name">) {
    return game.id ?? `${game.exePath}:${game.name}`;
}

function getGameEnabled(game: RunningGame, rules: GameRules) {
    const rule = rules[getGameKey(game)] ?? Object.values(rules).find(entry => entry.name === game.name);
    return rule?.enabled ?? settings.store.defaultEnabled;
}

function syncRegisteredGames() {
    if (!RunningGameStore.isGamesSeenLoaded()) {
        return;
    }

    const registeredGames = RunningGameStore.getGamesSeen().filter(game => !game.hidden);
    const currentRules = settings.store.gameRules;
    const nextRules: GameRules = {};

    for (const game of registeredGames) {
        const key = getGameKey(game);
        const existingKey = currentRules[key]
            ? key
            : Object.keys(currentRules).find(ruleKey => currentRules[ruleKey].name === game.name);
        const existingRule = existingKey ? currentRules[existingKey] : undefined;

        // Preserve a rule if Discord changes a game's key after registration.
        nextRules[key] = {
            name: game.name || game.exePath,
            enabled: existingRule?.enabled ?? settings.store.defaultEnabled
        };
    }

    const hasChanged = Object.keys(nextRules).length !== Object.keys(currentRules).length
        || Object.entries(nextRules).some(([key, rule]) =>
            currentRules[key]?.name !== rule.name || currentRules[key]?.enabled !== rule.enabled
        );

    if (hasChanged) {
        settings.store.gameRules = nextRules;
    }
}

function isRegisteredGame(game: RunningGame, registeredGames: RunningGame[]) {
    return registeredGames.some(registered =>
        (game.id != null && registered.id === game.id)
        || (game.exePath && registered.exePath === game.exePath)
    );
}

function handleRunningGamesChange(games: RunningGame[]) {
    syncRegisteredGames();

    const registeredGames = RunningGameStore.isGamesSeenLoaded()
        ? RunningGameStore.getGamesSeen().filter(game => !game.hidden)
        : [];
    const { gameRules, statusToSet } = settings.store;
    const hasEnabledGameRunning = games.some(game =>
        !game.hidden
        && isRegisteredGame(game, registeredGames)
        && getGameEnabled(game, gameRules)
    );

    setGameStatus(hasEnabledGameRunning ? statusToSet! : null);
}

function recheckRunningGames() {
    if (isPluginEnabled(settings.pluginName)) {
        handleRunningGamesChange(RunningGameStore.getRunningGames());
    }
}

function setGamesEnabled(games: { key: string; name: string; }[], enabled: boolean) {
    const gameRules = { ...settings.store.gameRules };

    for (const { key, name } of games) {
        gameRules[key] = { name, enabled };
    }

    settings.store.gameRules = gameRules;
}

function GameList() {
    const games = useStateFromStores([RunningGameStore], () =>
        RunningGameStore.getGamesSeen().filter(game => !game.hidden)
    );
    const { gameRules } = settings.use(["gameRules"]);
    const [search, setSearch] = useState("");

    useEffect(() => {
        syncRegisteredGames();
    }, [games]);

    const query = search.trim().toLocaleLowerCase();
    const filteredGames = games
        .map(game => ({
            key: getGameKey(game),
            name: game.name || game.exePath
        }))
        .filter(game => game.name.toLocaleLowerCase().includes(query))
        .sort((a, b) => a.name.localeCompare(b.name));

    return (
        <Flex flexDirection="column" gap="12px">
            <Paragraph>
                Enabled games are considered when changing your status. If multiple games are running, an enabled game is enough to apply the selected status.
            </Paragraph>

            <Flex gap="8px">
                <TextInput
                    value={search}
                    onChange={setSearch}
                    placeholder="Search registered games..."
                    autoFocus={false}
                />
                <Button
                    variant="secondary"
                    disabled={!filteredGames.length}
                    onClick={() => setGamesEnabled(filteredGames, true)}
                >
                    Enable All
                </Button>
                <Button
                    variant="secondary"
                    disabled={!filteredGames.length}
                    onClick={() => setGamesEnabled(filteredGames, false)}
                >
                    Disable All
                </Button>
            </Flex>

            {!filteredGames.length ? (
                <Paragraph>
                    {query ? `No games match "${search}"` : "Add a game to Registered Games to see it here."}
                </Paragraph>
            ) : (
                <div className={cl("games")}>
                    {filteredGames.map(({ key, name }) => (
                        <label key={key} className={cl("game")}>
                            <Checkbox
                                value={gameRules[key]?.enabled ?? settings.store.defaultEnabled}
                                onChange={(_, enabled) => setGamesEnabled([{ key, name }], enabled)}
                                shape={Checkbox.Shapes.BOX}
                                type={Checkbox.Types.DEFAULT}
                            />
                            <Paragraph className={cl("game-name")} title={name}>{name}</Paragraph>
                        </label>
                    ))}
                </div>
            )}
        </Flex>
    );
}

interface RegisteredGameProps {
    id?: string;
    exePath: string;
    name: string;
}

function GameToggleIcon({ game }: { game: RegisteredGameProps; }) {
    const { gameRules, defaultEnabled } = settings.use(["gameRules", "defaultEnabled"]);
    const key = getGameKey(game);
    const rule = gameRules[key] ?? Object.values(gameRules).find(entry => entry.name === game.name);
    const enabled = rule?.enabled ?? defaultEnabled;

    function toggleGame(event: React.MouseEvent<HTMLButtonElement>) {
        event.stopPropagation();
        event.preventDefault();

        settings.store.gameRules = {
            ...settings.store.gameRules,
            [key]: {
                name: game.name || game.exePath,
                enabled: !enabled
            }
        };
    }

    return (
        <Tooltip text={enabled ? "Disable Auto DND for this game" : "Enable Auto DND for this game"}>
            {tooltipProps => (
                <button
                    {...tooltipProps}
                    type="button"
                    aria-label={enabled ? "Disable Auto DND for this game" : "Enable Auto DND for this game"}
                    aria-pressed={enabled}
                    onClick={toggleGame}
                    style={{
                        all: "unset",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        marginLeft: 12
                    }}
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <circle
                            cx="12"
                            cy="12"
                            r="9"
                            stroke="currentColor"
                            strokeWidth="2"
                        />
                        {enabled && <circle cx="12" cy="12" r="3" fill="currentColor" />}
                    </svg>
                </button>
            )}
        </Tooltip>
    );
}

function RegisteredGameToggleButton(props: RegisteredGameProps) {
    return (
        <ErrorBoundary noop>
            <GameToggleIcon game={props} />
        </ErrorBoundary>
    );
}

const settings = definePluginSettings({
    statusToSet: {
        type: OptionType.SELECT,
        description: "Status to set while playing an enabled game",
        onChange: recheckRunningGames,
        options: [
            {
                label: "Online",
                value: "online",
            },
            {
                label: "Idle",
                value: "idle",
            },
            {
                label: "Do Not Disturb",
                value: "dnd",
                default: true
            },
            {
                label: "Invisible",
                value: "invisible",
            }
        ] as const
    },
    defaultEnabled: {
        type: OptionType.BOOLEAN,
        description: "Enable newly registered games by default",
        default: true
    },
    gameRules: {
        type: OptionType.COMPONENT,
        default: {} as GameRules,
        component: () => (
            <ExpandableSection renderContent={GameList}>
                <Paragraph weight="medium" size="md">Registered games</Paragraph>
            </ExpandableSection>
        ),
        onChange: recheckRunningGames
    }
});

export default definePlugin({
    name: "AutoDNDWhilePlaying",
    description: "Automatically updates your online status when launching games",
    tags: ["Activity", "Utility"],
    authors: [Devs.thororen, Devs.Guliveer],
    settings,

    patches: [
        {
            find: ".Messages.SETTINGS_GAMES_TOGGLE_OVERLAY",
            replacement: {
                match: /\\(\\)\\.removeGame.+?null(?<=(\\i)\\?\\i=\\i\\.\\i\\.Messages\\.SETTINGS_GAMES_NOW_PLAYING_STATE.+?=(\\i)\\.overlay.+?)/,
                replace: (match, nowPlaying, props) => `${match},$self.RegisteredGameToggleButton(${props})`
            }
        }
    ],

    RegisteredGameToggleButton,

    flux: {
        RUNNING_GAMES_CHANGE({ games }) {
            syncRegisteredGames();
            handleRunningGamesChange(games);
        }
    },

    start() {
        RunningGameStore.addChangeListener(syncRegisteredGames);
        syncRegisteredGames();
        UserSettingsProtoStore.addChangeListener(handleUserSettingsChange);
        handleRunningGamesChange(RunningGameStore.getRunningGames());
    },

    stop() {
        RunningGameStore.removeChangeListener(syncRegisteredGames);
        UserSettingsProtoStore.removeChangeListener(handleUserSettingsChange);
        setGameStatus(null);
    }
});
