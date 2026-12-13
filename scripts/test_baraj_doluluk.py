import unittest

from update_baraj_doluluk import parse

SAMPLE = """<main><h3>İSKİ ORTALAMA BARAJ DOLULUK ORANI</h3><svg><text>77.35%</text></svg>
<p>Son Güncelleme Zamanı : 13/12/2026 09:14:17</p></main>"""


class BarajTest(unittest.TestCase):
    def test_reads_value_and_time(self):
        doc = parse(SAMPLE)
        self.assertEqual(doc["percent"], 77.35)
        self.assertEqual(doc["source_updated_at"], "2026-12-13T09:14:17+03:00")

    def test_refuses_empty_page(self):
        with self.assertRaises(ValueError):
            parse("<main>Baraj Doluluk Oranları</main>")


if __name__ == "__main__":
    unittest.main()
