"""Entrepôt de rimes : détecteur de rimes pour le rap français."""


def main() -> None:
    from .cli import main as cli_main

    cli_main()
