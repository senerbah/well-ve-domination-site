"""
Minimal graph builders for the live in-browser calculator (loaded
into Pyodide alongside ve_domination/core.py). These are literal
copies of the small builder functions each family script already
uses (nx.cycle_graph directly for plain cycles;
build_cycle_with_path_lengths from unicyclic/main.py;
build_friendship_graph from friendship/main.py; build_windmill_graph
from cactus/windmill.py; build_chain_cactus from cactus/chain.py) —
not re-derived, just gathered in one place so the browser doesn't
need to load each family's full sweep script (sys.path bootstrap,
__main__ guard, sweep loop, etc.).
"""

import networkx as nx


def build_cycle_with_path_lengths(n, path_lengths, attach=0):
    G = nx.cycle_graph(n)
    next_id = n
    for L in path_lengths:
        prev = attach
        for _ in range(L):
            G.add_edge(prev, next_id)
            prev = next_id
            next_id += 1
    return G


def build_friendship_graph(k, center=0):
    G = nx.Graph()
    G.add_node(center)
    next_id = center + 1
    for _ in range(k):
        a, b = next_id, next_id + 1
        G.add_edge(center, a)
        G.add_edge(center, b)
        G.add_edge(a, b)
        next_id += 2
    return G


def build_windmill_graph(k, m, center=0):
    G = nx.Graph()
    G.add_node(center)
    next_id = center + 1
    for _ in range(k):
        prev = center
        for _ in range(m - 1):
            v = next_id
            G.add_edge(prev, v)
            prev = v
            next_id += 1
        G.add_edge(prev, center)
    return G


def build_chain_cactus(cycle_sizes):
    G = nx.Graph()
    next_id = 0
    prev_attach = None
    for m in cycle_sizes:
        ids = list(range(next_id, next_id + m))
        for i in range(m):
            G.add_edge(ids[i], ids[(i + 1) % m])
        if prev_attach is not None:
            G.add_edge(prev_attach, ids[0])
        prev_attach = ids[0]
        next_id += m
    return G


def build_custom_graph(nodes, edges):
    """A user-drawn graph: arbitrary vertex ids, arbitrary edge list."""
    G = nx.Graph()
    G.add_nodes_from(int(v) for v in nodes)
    for u, v in edges:
        G.add_edge(int(u), int(v))
    return G


def private_edges_for_set(analyzer, S):
    """For each vertex in S, the edge(s) it ve-dominates that no other
    member of S also ve-dominates (Proposition 2.1's private edges).
    A genuinely minimal S has at least one such edge per vertex."""
    S = list(S)
    result = {}
    for i, v in enumerate(S):
        others = set()
        for j, u in enumerate(S):
            if j != i:
                others |= analyzer.windows[u]
        priv = analyzer.windows[v] - others
        result[v] = [list(analyzer.edges[k]) for k in sorted(priv)]
    return result


def compute(slug, params):
    """
    Build the graph for (slug, params), run VEDominationAnalyzer, and
    return a plain dict ready for json.dumps. `VEDominationAnalyzer`
    is not imported here — the browser runtime execs core.py's source
    into the same global namespace before this file, so the name is
    already available as a global by the time compute() is called.
    """
    if slug == 'custom':
        G = build_custom_graph(params['nodes'], params['edges'])
    elif slug == 'cycles':
        G = nx.cycle_graph(int(params['n']))
    elif slug == 'unicyclic':
        G = build_cycle_with_path_lengths(int(params['n']), (int(params['path']),))
    elif slug == 'friendship':
        G = build_friendship_graph(int(params['k']))
    elif slug == 'cactus-windmill':
        G = build_windmill_graph(int(params['k']), int(params['m']))
    elif slug == 'cactus-chain':
        G = build_chain_cactus((int(params['m']),) * int(params['k']))
    else:
        raise ValueError(f'unknown slug: {slug}')

    total = G.number_of_nodes()

    if total == 0 or G.number_of_edges() == 0:
        return {
            'gamma_ve': 0, 'Gamma_ve': 0, 'gap': 0, 'well': True,
            'minimal_set_count': 1,
            'nodes': list(G.nodes()), 'edges': [],
            'gamma_set': [], 'Gamma_set': [],
            'gamma_private': {}, 'Gamma_private': {},
        }

    analyzer = VEDominationAnalyzer(G)
    result = analyzer.analyze(method='backtrack', light=(total > 20))

    gamma_set = list(result['gamma_sets'][0]) if result['gamma_sets'] else []
    Gamma_set = list(result['Gamma_sets'][0]) if result['Gamma_sets'] else []

    return {
        'gamma_ve': result['gamma'],
        'Gamma_ve': result['Gamma'],
        'gap': result['gap'],
        'well': bool(result['well']),
        'minimal_set_count': result.get('count', len(result['minimal_sets'] or [])),
        'nodes': list(G.nodes()),
        'edges': [list(e) for e in G.edges()],
        'gamma_set': gamma_set,
        'Gamma_set': Gamma_set,
        'gamma_private': private_edges_for_set(analyzer, gamma_set),
        'Gamma_private': private_edges_for_set(analyzer, Gamma_set),
    }
