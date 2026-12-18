/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { getUserSettingLazy } from "@api/UserSettings";
import { Devs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import { RunningGameStore, UserSettingsProtoStore, useEffect, useState } from "@webpack/common";

interface Game {
    id?: string;
    name: string;
    exePath: string;
    hidden?: boolean;
}

const StatusSettings = getUserSettingLazy<string>("status", "status")!;

let savedStatus: string | null = null;
let lastStatus: string | null = null;

function getGameKey(game: Game) {
    return game.id ?? game.exePath;
}

function isWhitelistedGameRunning(games: Game[]) {
    const whitelistedGames = settings.store.whitelistedGames as string[];
    return games.some(game =>
        whitelistedGames.includes(game.id ?? "") || whitelistedGames.includes(game.exePath)
    );
}

async function setStatus(status: string) {
    lastStatus = status;
    await StatusSettings.updateSetting(status);
}

async function handleRunningGamesChange(games: Game[]) {
    const status = StatusSettings.getSetting();
    const hasMatchingGame = settings.store.useWhitelist
        ? isWhitelistedGameRunning(games)
        : games.length > 0;

    if (hasMatchingGame) {
        if (status !== settings.store.statusToSet && status !== "invisible") {
            savedStatus ??= status;
            await setStatus(settings.store.statusToSet);
        }
    } else if (savedStatus) {
        const toRestore = savedStatus;
        savedStatus = null;

        if (status !== toRestore) {
            await setStatus(toRestore);
        }
    }
}

function handleUserSettingsChange() {
    const status = StatusSettings.getSetting();
    if (status !== lastStatus) {
        lastStatus = status;
        savedStatus = null;
    }
}

function WhitelistedGamesComponent({ setValue }: { setValue: (value: string[]) => void; }) {
    const [games, setGames] = useState<Game[]>(() => RunningGameStore.getGamesSeen());

    useEffect(() => {
        const updateGames = () => setGames(RunningGameStore.getGamesSeen());
        RunningGameStore.addChangeListener(updateGames);
        updateGames();

        return () => RunningGameStore.removeChangeListener(updateGames);
    }, []);

    const { whitelistedGames: selectedGames } = settings.use(["whitelistedGames"]);

    function toggleGame(game: Game, checked: boolean) {
        const gameKey = getGameKey(game);
        const nextGames = checked
            ? [...selectedGames, gameKey]
            : selectedGames.filter(key => key !== gameKey);

        setValue(nextGames);
    }

    const sortedGames = [...games]
        .filter(game => !game.hidden)
        .sort((a, b) => a.name.localeCompare(b.name));

    return (
        <section>
            <div style={{ fontWeight: 600, marginBottom: 8 }}>Whitelisted games</div>
            <div style={{ color: "var(--text-muted)", marginBottom: 8 }}>
                Select the registered games that should trigger the status change.
            </div>
            {sortedGames.length === 0 ? (
                <div style={{ color: "var(--text-muted)" }}>
                    No registered games found. Add games in Discord's Registered Games settings first.
                </div>
            ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 240, overflowY: "auto" }}>
                    {sortedGames.map(game => {
                        const gameKey = getGameKey(game);
                        return (
                            <label key={gameKey} style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                                <input
                                    type="checkbox"
                                    checked={selectedGames.includes(gameKey)}
                                    onChange={event => toggleGame(game, event.currentTarget.checked)}
                                />
                                <span>{game.name}</span>
                            </label>
                        );
                    })}
                </div>
            )}
        </section>
    );
}

function recheckRunningGames() {
    void handleRunningGamesChange(RunningGameStore.getRunningGames());
}

const settings = definePluginSettings({
    statusToSet: {
        type: OptionType.SELECT,
        description: "Status to set while playing a game",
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
        ]
    },
    useWhitelist: {
        type: OptionType.BOOLEAN,
        description: "Only change your status when a selected game is running",
        default: false,
        onChange: recheckRunningGames
    },
    whitelistedGames: {
        type: OptionType.COMPONENT,
        default: [] as string[],
        component: props => <WhitelistedGamesComponent setValue={props.setValue} />,
        onChange: recheckRunningGames,
        hidden: () => !settings.store.useWhitelist
    }
});

export default definePlugin({
    name: "AutoDNDWhilePlaying",
    description: "Automatically updates your online status when launching games, optionally only for selected games",
    tags: ["Activity", "Utility"],
    authors: [Devs.thororen],
    settings,

    flux: {
        RUNNING_GAMES_CHANGE({ games }) {
            return handleRunningGamesChange(games);
        }
    },

    start() {
        lastStatus = StatusSettings.getSetting();
        UserSettingsProtoStore.addChangeListener(handleUserSettingsChange);
        void handleRunningGamesChange(RunningGameStore.getRunningGames());
    },

    stop() {
        UserSettingsProtoStore.removeChangeListener(handleUserSettingsChange);
    }
});
