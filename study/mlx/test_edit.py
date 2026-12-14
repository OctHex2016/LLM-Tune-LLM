"""Run with python3 -B study/mlx/test_edit.py. No MLX or checkpoint required."""
import unittest

from edit_rows import dot, edit


class Exercise(unittest.TestCase):
    def test_two_rows_change_but_originals_stay_intact(self):
        w, d, h = [0.25,0.75], [1.0,0.0], [2.0,1.0]
        wm, dm = edit(w,d,h)
        self.assertAlmostEqual(dot(wm,h),2.125)
        self.assertAlmostEqual(dot(dm,h),1.125)
        self.assertEqual([w,d,h],[[0.25,0.75],[1.0,0.0],[2.0,1.0]])
        self.assertAlmostEqual(dot(wm,[1,-2]),dot(w,[1,-2]))
        self.assertAlmostEqual(dot(dm,[1,-2]),dot(d,[1,-2]))

    def test_target_is_specified_and_zero_vector_is_invalid(self):
        w,d,h = [1,2,3],[6,5,4],[1,2,4]
        for m in [-2,0,1,4.5]:
            a,b = edit(w,d,h,m)
            self.assertAlmostEqual(dot(a,h)-dot(b,h),m)
        with self.assertRaises(ValueError):
            edit(w,d,[0,0,0])


if __name__ == '__main__':
    unittest.main()
