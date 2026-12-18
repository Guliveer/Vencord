/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { getUserSettingLazy } from "@api/UserSettings";
import { Button } from "@components/Button";
import { Flex } from "@components/Flex";
import { Heading } from "@components/Heading";
import { Margins } from "@components/margins";
import { Paragraph } from "@components/Paragraph";
import { Devs } from "@utils/constants";
import definePlugin, { OptionType } from "@utils/types";
import { Checkbox, RunningGameStore, TextInput, useEffect, UserSettingsProtoStore, useState } from "@webpack/common";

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
    const [search, setSearch] = useState("");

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
            ? [...selectedGames.filter(key => key !== gameKey), gameKey]
            : selectedGames.filter(key => key !== gameKey);

        setValue(nextGames);
    }

    const sortedGames = [...games]
        .filter(game => !game.hidden)
        .sort((a, b) => a.name.localeCompare(b.name));

    const filteredGames = sortedGames.filter(game =>
        game.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
    );

    function selectVisibleGames() {
        const visibleKeys = new Set(filteredGames.map(getGameKey));
        setValue([...new Set([...selectedGames, ...visibleKeys])]);
    }

    const selectedCount = selectedGames.length;

    return (
        <Flex flexDirection="column" className={Margins.top8} gap="12px">
            <Flex flexDirection="column" gap="4px">
                <Heading tag="h4">Choose games</Heading>
                <Paragraph>
                    This list comes from Discord's detected games in User Settings → Registered Games.
                    AutoDND does not scan your computer or add games here. To make a game appear,
                    add it in Discord's Registered Games settings or let Discord detect it first.
                </Paragraph>
            </Flex>

            <Flex flexDirection="row" alignItems="center" justifyContent="space-between">
                <Paragraph>
                    <strong>{selectedCount}</strong> selected
                    {sortedGames.length > 0 && ` · ${sortedGames.length} available`}
                </Paragraph>
                <Flex flexDirection="row" gap="8px">
                    <Button size="small" variant="secondary" disabled={filteredGames.length === 0} onClick={selectVisibleGames}>
                        Select visible
                    </Button>
                    <Button size="small" variant="secondary" disabled={selectedCount === 0} onClick={() => setValue([])}>
                        Clear
                    </Button>
                </Flex>
            </Flex>

            {sortedGames.length > 0 && (
                <TextInput
                    value={search}
                    onChange={setSearch}
                    placeholder="Search registered games..."
                    autoFocus={false}
                />
            )}

            {sortedGames.length === 0 ? (
                <div
                    style={{
                        padding: "16px",
                        borderRadius: "8px",
                        background: "var(--background-secondary)",
                        textAlign: "center"
                    }}
                >
                    <Heading tag="h5">No games found</Heading>
                    <Paragraph>
                        Open Discord's User Settings → Registered Games and add a game or launch one
                        so Discord can detect it. It will appear here once Discord knows about it.
                    </Paragraph>
                </div>
            ) : filteredGames.length === 0 ? (
                <Paragraph>No games match "{search}". Try a different search.</Paragraph>
            ) : (
                <div
                    style={{
                        display: "flex",
                        flexDirection: "column",
                        maxHeight: "280px",
                        overflowY: "auto",
                        borderRadius: "8px",
                        background: "var(--background-secondary)"
                    }}
                >
                    {filteredGames.map((game, index) => {
                        const gameKey = getGameKey(game);
                        const checked = selectedGames.includes(gameKey);

                        return (
                            <label
                                key={gameKey}
                                style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "12px",
                                    minHeight: "48px",
                                    padding: "0 12px",
                                    cursor: "pointer",
                                    borderBottom: index === filteredGames.length - 1 ? "none" : "1px solid var(--background-modifier-accent)"
                                }}
                            >
                                <span
                                    aria-hidden="true"
                                    style={{
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        width: "32px",
                                        height: "32px",
                                        flexShrink: 0,
                                        borderRadius: "8px",
                                        color: "var(--interactive-icon-default)",
                                        background: "var(--background-tertiary)"
                                    }}
                                >
                                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                                        <path d="M7 8h10a4 4 0 0 1 3.8 2.8l1 3.5a2.5 2.5 0 0 1-4.2 2.5l-2.1-2H8.5l-2.1 2a2.5 2.5 0 0 1-4.2-2.5l1-3.5A4 4 0 0 1 7 8Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                                        <path d="M7 10.5v3M5.5 12h3M16.5 11.5h.01M18.5 13.5h.01" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                                    </svg>
                                </span>
                                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                    {game.name}
                                </span>
                                <Checkbox
                                    value={checked}
                                    onChange={(_, value: boolean) => toggleGame(game, value)}
                                />
                            </label>
                        );
                    })}
                </div>
            )}
        </Flex>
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
