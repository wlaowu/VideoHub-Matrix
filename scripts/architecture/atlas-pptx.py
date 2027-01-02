"""Export the technical atlas with its own title, page index and review prompt."""

from slides import ROOT, export

if __name__ == "__main__":
    folder = ROOT / "docs/05-技术架构"
    export(folder / "07-架构图", folder / "08-技术演示/VideoHub-Matrix-技术架构.pptx",
           "VideoHub Matrix 3.0 技术架构与故障恢复", atlas=True)
