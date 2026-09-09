from itertools import combinations
from collections import Counter


class VEDominationAnalyzer:

    def __init__(self, G):

        self.G = G
        self.edges = list(G.edges())
        self.m = len(self.edges)

        self.edge_index = {
            tuple(sorted(e)): i
            for i, e in enumerate(self.edges)
        }

        self.index_to_edge = {
            i: e
            for e, i in self.edge_index.items()
        }

        self.windows = self._build_windows()
        self.windows_mask = self._build_windows_mask()

        # Sorted vertex list for stable ordering
        self.V = sorted(self.G.nodes())
        self.n = len(self.V)

        # suffix_reachable[pos] = OR of windows_mask for V[pos:]
        # Used for O(1) dead-end detection
        self._build_suffix_reachable()

        self.all_edges_mask = (1 << self.m) - 1 if self.m > 0 else 0

    # -------------------------------------------------
    # Build windows (set-based and bitmask)
    # Rule: u ve-dominates edge vw  iff  u in N[v] ∪ N[w]
    # -------------------------------------------------

    def _build_windows(self):

        windows = {}

        for v in self.G.nodes():

            dominated = set()

            for e in self.G.edges(v):

                e = tuple(sorted(e))
                dominated.add(self.edge_index[e])

                a, b = e

                for adj in self.G.edges(a):
                    dominated.add(
                        self.edge_index[tuple(sorted(adj))]
                    )

                for adj in self.G.edges(b):
                    dominated.add(
                        self.edge_index[tuple(sorted(adj))]
                    )

            windows[v] = dominated

        return windows

    def _build_windows_mask(self):   #111111000011111

        masks = {}

        for v, edge_set in self.windows.items():

            m = 0

            for idx in edge_set:
                m |= (1 << idx)

            masks[v] = m

        return masks

    def _build_suffix_reachable(self):

        V = self.V
        n = self.n

        self.suffix_reachable = [0] * (n + 1)

        for pos in range(n - 1, -1, -1):

            self.suffix_reachable[pos] = (
                self.suffix_reachable[pos + 1]
                | self.windows_mask[V[pos]]
            )

    # -------------------------------------------------
    # Basic predicates
    # -------------------------------------------------

    def covered_edges(self, S):

        covered = set()

        for v in S:
            covered |= self.windows[v]

        return covered

    def is_ve_dominating(self, S):

        return len(self.covered_edges(S)) == self.m

    def is_minimal(self, S):

        if not self.is_ve_dominating(S):
            return False

        S = set(S)

        for v in S:

            if self.is_ve_dominating(S - {v}):
                return False

        return True

    # -------------------------------------------------
    # Brute-force enumeration (for verification)
    # -------------------------------------------------

    def find_all_minimal_sets_brute(self):
        """
        Exhaustive combinations check.
        Returns (list_of_sets, stats_dict).
        """

        V = list(self.G.nodes())
        minimal_sets = []
        calls = 0
        rejected = 0

        for r in range(1, len(V) + 1):

            for S in combinations(V, r):

                calls += 1

                if self.is_minimal(S):
                    minimal_sets.append(tuple(sorted(S)))
                else:
                    rejected += 1

        stats = {
            'calls': calls,
            'pruned': rejected,
        }

        return minimal_sets, stats

    # -------------------------------------------------
    # Backtracking with pruning
    # -------------------------------------------------

    def find_all_minimal_sets_backtrack(self, on_found=None):
        """
        Recursive backtracking with three pruning rules:

        P1 (zero gain)    – skip v if it covers no new edges
        P2 (private kill) – skip v if it eliminates any existing
                            member's private edges
        P3 (dead end)     – prune branch if some uncovered edge
                            has no remaining candidate (suffix mask)

        on_found: optional callable(S) invoked for each minimal set.
          When provided the set is not stored internally — the caller
          owns the collection logic.  Returns stats_dict only.
          When None (default) sets are accumulated and returned as a
          list: returns (list_of_sets, stats_dict).
        """

        V = self.V
        n = self.n
        all_mask = self.all_edges_mask
        wm = self.windows_mask
        sr = self.suffix_reachable

        results = []   # used only when on_found is None
        _emit = on_found if on_found is not None else results.append

        stats = {
            'calls': 0,
            'pruned_zero_gain': 0,
            'pruned_private': 0,
            'pruned_dead_end': 0,
        }

        def backtrack(S, covered, start_pos, private):

            stats['calls'] += 1

            uncovered = all_mask & ~covered

            if not uncovered:
                # P2 guarantees all private sets are non-empty here
                _emit(tuple(sorted(S)))
                return

            # P3: dead-end — some uncovered edge is beyond all
            # remaining vertices' reach
            if uncovered & ~sr[start_pos]:
                stats['pruned_dead_end'] += 1
                return

            for pos in range(start_pos, n):

                v = V[pos]

                # P1: zero gain
                gain = wm[v] & ~covered

                if not gain:
                    stats['pruned_zero_gain'] += 1
                    continue

                # P2: adding v must not kill any member's private set
                new_private = {}
                skip = False

                for u in S:

                    np = private[u] & ~wm[v]

                    if not np:
                        stats['pruned_private'] += 1
                        skip = True
                        break

                    new_private[u] = np

                if skip:
                    continue

                # private edges of v = edges it covers that S doesn't yet
                new_private[v] = gain

                backtrack(
                    S + [v],
                    covered | wm[v],
                    pos + 1,
                    new_private
                )

        backtrack([], 0, 0, {})

        stats['pruned'] = (
            stats['pruned_zero_gain']
            + stats['pruned_private']
            + stats['pruned_dead_end']
        )

        if on_found is not None:
            return stats          # caller owns the results
        return results, stats

    # -------------------------------------------------
    # Format helpers
    # -------------------------------------------------

    def edge_label(self, idx):

        u, v = self.index_to_edge[idx]

        return f"{{{u},{v}}}"

    def format_set_detail(self, S):

        lines = []

        vertices = sorted(S)

        lines.append(
            f"S = {{{', '.join(str(v) for v in vertices)}}}"
            f"    |S| = {len(S)}"
        )

        for v in vertices:

            dominated_edges = sorted(
                self.index_to_edge[i]
                for i in self.windows[v]
            )

            labels = [f"{{{u},{w}}}" for u, w in dominated_edges]

            lines.append(
                f"  v={v}  ve-dominates:  "
                + ",  ".join(labels)
            )

        return "\n".join(lines)

    # -------------------------------------------------
    # Unified analysis entry point
    # -------------------------------------------------

    def analyze(self, method='backtrack', light=False,
                pattern_key=None, gaps_fn=None,
                pattern_fn=None, characterize_fn=None):
        """
        Returns a result dict with:
          minimal_sets, distribution, gamma, Gamma,
          gap, well, gamma_sets, Gamma_sets, stats
        method : 'backtrack' (default) or 'brute'
        light  : when True, stream results without storing all sets.
                 Only count, cardinalities, and one representative per
                 extreme are kept.  Use for large graphs (n > LIGHT_N).
                 Brute-force always uses full mode regardless.

        Family-specific pattern accumulation (optional, light mode only):
        when a family wants per-size canonical-pattern statistics
        collected in the same pass (no second traversal), it supplies:
          pattern_key    : opaque value passed through to gaps_fn
                           (e.g. cycle size n for the cycle family)
          gaps_fn(S, pattern_key) -> gaps tuple
          pattern_fn(gaps) -> canonical pattern (hashable)
          characterize_fn(gaps) -> (passes: bool, details: dict)
        Leaving gaps_fn as None (default) skips pattern accumulation
        entirely — this class makes no assumptions about any family's
        pattern/characterization theory.
        """

        # --- full mode ---
        if not light or method == 'brute':

            if method == 'backtrack':
                minimal_sets, stats = self.find_all_minimal_sets_backtrack()
            else:
                minimal_sets, stats = self.find_all_minimal_sets_brute()

            minimal_sets = sorted(minimal_sets)
            sizes        = [len(S) for S in minimal_sets]
            distribution = Counter(sizes)
            gamma        = min(sizes) if sizes else None
            Gamma        = max(sizes) if sizes else None

            return {
                'minimal_sets': minimal_sets,
                'count':        len(minimal_sets),
                'distribution': distribution,
                'gamma':        gamma,
                'Gamma':        Gamma,
                'gap':          (Gamma - gamma) if gamma is not None else None,
                'well':         (gamma == Gamma) if gamma is not None else None,
                'gamma_sets':   [S for S in minimal_sets if len(S) == gamma],
                'Gamma_sets':   [S for S in minimal_sets if len(S) == Gamma],
                'stats':        stats,
                'light':        False,
                'stream_pa':    None,
            }

        # --- light mode (backtrack only) ---
        # Streams results through a callback; nothing is kept in a list.
        # Pattern data (cycle-specific) is accumulated per-size so we can
        # classify gamma / Gamma patterns after the full traversal.

        count        = [0]
        gamma        = [None]
        Gamma        = [None]
        gamma_rep    = [None]
        Gamma_rep    = [None]
        distribution = Counter()

        # Pattern accumulators (only when cycle_n is supplied)
        pat_by_size  = {}   # size -> Counter{ canonical_pattern -> count }
        pat_examples = {}   # canonical_pattern -> first S seen
        pat_raw      = {}   # canonical_pattern -> raw gaps of first S
        all_verified = [True]

        def on_found(S):
            count[0] += 1
            k = len(S)
            distribution[k] += 1

            if gamma[0] is None or k < gamma[0]:
                gamma[0]     = k
                gamma_rep[0] = S
            if Gamma[0] is None or k > Gamma[0]:
                Gamma[0]     = k
                Gamma_rep[0] = S

            if gaps_fn is not None:
                gaps = gaps_fn(S, pattern_key)
                pat  = pattern_fn(gaps)

                if k not in pat_by_size:
                    pat_by_size[k] = Counter()
                pat_by_size[k][pat] += 1

                if pat not in pat_examples:
                    pat_examples[pat] = S
                    pat_raw[pat]      = gaps

                ok, _ = characterize_fn(gaps)
                if not ok:
                    all_verified[0] = False

        stats = self.find_all_minimal_sets_backtrack(on_found=on_found)

        g = gamma[0]
        G = Gamma[0]

        # Build pattern-analysis dict (same schema as analyze_cycle_patterns)
        stream_pa = None
        if gaps_fn is not None:
            all_counts   = Counter()
            gamma_counts = Counter()
            Gamma_counts = Counter()
            for size, cnt_dict in pat_by_size.items():
                for pat, cnt in cnt_dict.items():
                    all_counts[pat] += cnt
                    if size == g:
                        gamma_counts[pat] += cnt
                    if size == G:
                        Gamma_counts[pat] += cnt
            stream_pa = {
                'all_counts':   all_counts,
                'gamma_counts': gamma_counts,
                'Gamma_counts': Gamma_counts,
                'examples':     pat_examples,
                'raw_example':  pat_raw,
                'all_verified': all_verified[0],
            }

        return {
            'minimal_sets': None,                  # not stored
            'count':        count[0],
            'distribution': distribution,
            'gamma':        g,
            'Gamma':        G,
            'gap':          (G - g) if g is not None else None,
            'well':         (g == G) if g is not None else None,
            'gamma_sets':   [gamma_rep[0]] if gamma_rep[0] else [],
            'Gamma_sets':   [Gamma_rep[0]] if Gamma_rep[0] else [],
            'stats':        stats,
            'light':        True,
            'stream_pa':    stream_pa,
        }
