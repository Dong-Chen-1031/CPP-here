// Completion order for contest code: clangd lists vector's members almost
// alphabetically, and atomic_long before accumulate. Scores are weighted by
// how often contest code uses a name. CodeMirror still ranks by match first.

/** Always first: clangd ranks cout below char, const and count. */
const TOP = `cin cout`;

/** Names contest code uses all the time, the most used first. */
const COMMON = `
    push_back size endl begin end first second sort int long vector
    string emplace_back pop_back back front empty insert erase find count
    push pop top clear resize min max swap pair map set double char bool void
    auto const return for while if else break continue true false using
    namespace std main
`;

/** Names contest code uses often, the most used first. */
const FREQUENT = `
    lower_bound upper_bound substr length emplace assign reverse accumulate
    unique fill memset abs gcd lcm unordered_map unordered_set multiset multimap
    queue priority_queue stack deque greater less make_pair make_tuple tuple
    get tie max_element min_element iota next_permutation prev_permutation
    binary_search bitset array to_string stoi stoll getline printf scanf puts
    sqrt pow log2 ceil floor ios_base sync_with_stdio nullptr numeric_limits
    INT_MAX INT_MIN LLONG_MAX LLONG_MIN rbegin rend at data shrink_to_fit
    reserve rotate partial_sum count_if find_if all_of any_of none_of
    __gcd __lg __builtin_popcount __builtin_popcountll __builtin_clz
    __builtin_clzll __builtin_ctz __builtin_ctzll __int128 size_t
    struct class typedef template typename operator static inline constexpr
    unsigned signed short sizeof new delete switch case default do
`;

// 5 down to 3 along COMMON, 2 down to 1.5 along FREQUENT.
const weights = new Map<string, number>();
const list = (names: string) => names.split(/\s+/).filter(Boolean);
list(FREQUENT).forEach((name, i, all) =>
    weights.set(name, 2 - (0.5 * i) / all.length),
);
list(COMMON).forEach((name, i, all) =>
    weights.set(name, 5 - (2 * i) / all.length),
);
const top = list(TOP);

/** Reserved names, C macros and families (atomic_, wcs), fopen64 and the like. */
const RARE =
    /^_|^[A-Z][A-Z0-9_]+$|^(atomic|pthread|wcs|wmem|mbs|mbr|va_|errno)|(?<!int)64(_t)?$/;

/** How much more (or less) likely contest code is to want `name`. */
export function weight(name: string): number {
    return weights.get(name) ?? (RARE.test(name) ? 0.25 : 1);
}

interface Item {
    label: string;
    filterText?: string;
    sortText?: string;
    score?: number;
    kind?: number;
}

/** LSP's CompletionItemKind.Module: clangd's kind for namespaces. */
const NAMESPACE = 9;

/** Re-sorts clangd's completion items for contest code, in place. */
export function rankCompletions(items: Item[]): void {
    const ranked = items.map((item, index) => {
        const name = (item.filterText ?? item.label).trim();
        const first = top.indexOf(name);
        if (first >= 0) return { item, score: 1000 - first, index };
        const base = item.score ?? 1 / (index + 1);
        // clangd ranks namespaces high; contest code rarely wants any but std.
        const kind = item.kind === NAMESPACE && name !== "std" ? 0.5 : 1;
        return { item, score: base * weight(name) * kind, index };
    });
    ranked.sort((a, b) => b.score - a.score || a.index - b.index);
    const width = String(ranked.length).length;
    ranked.forEach(({ item, score }, i) => {
        item.score = score;
        item.sortText = String(i).padStart(width, "0");
        items[i] = item;
    });
}
