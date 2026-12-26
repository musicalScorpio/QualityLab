"""Exercise the oracle itself: a broken evaluator must not pass golden tests."""
import unittest
from rdflib import Graph, Literal, URIRef
from run_golden import graph_metrics, rows_equal


class OracleTests(unittest.TestCase):
    def test_missing_and_invented_fact_fail_even_with_equal_counts(self):
        expected = {(URIRef("urn:s"), URIRef("urn:p"), Literal("expected"))}
        actual = {(URIRef("urn:s"), URIRef("urn:p"), Literal("unexpected"))}
        metrics = graph_metrics(actual, expected)
        self.assertFalse(metrics["equal"])
        self.assertEqual((metrics["missing"], metrics["unexpected"]), (1, 1))
        self.assertEqual((metrics["precision"], metrics["recall"]), (0, 0))

    def test_empty_graph_has_defined_exact_score(self):
        self.assertTrue(graph_metrics(set(), set())["equal"])
        self.assertEqual(graph_metrics(set(), set())["precision"], 1)

    def test_query_order_ignored_but_duplicate_rows_fail(self):
        a, b = {"x": "a"}, {"x": "b"}
        self.assertTrue(rows_equal([a, b], [b, a]))
        self.assertFalse(rows_equal([a, a, b], [a, b]))
        self.assertFalse(rows_equal([a], [b]))

    def test_rdf_serialization_order_and_prefixes_irrelevant(self):
        a = Graph().parse(data="@prefix a: <urn:> . a:s a:p a:o ; a:q \"v\" .", format="turtle")
        b = Graph().parse(data='<urn:s> <urn:q> "v" .\n<urn:s> <urn:p> <urn:o> .\n', format="nt")
        self.assertTrue(graph_metrics(set(a), set(b))["equal"])
