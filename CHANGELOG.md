# Changelog

## [0.24.0](https://github.com/LindemannRock/proof-carrying-workflows/compare/v0.23.0...v0.24.0) (2026-12-29)


### Added

* check live certificate coverage and disclose dependency review gaps ([51794c6](https://github.com/LindemannRock/proof-carrying-workflows/commit/51794c659404b10d3d1a17e362defeaf70f50c2a))

## [0.23.0](https://github.com/LindemannRock/proof-carrying-workflows/compare/v0.22.0...v0.23.0) (2026-12-29)


### Added

* **cli:** show which review certificates still apply after a change ([ca0eb85](https://github.com/LindemannRock/proof-carrying-workflows/commit/ca0eb855ee1c5d77762ecc1f34d73e53b85d0bfb))

## [0.22.0](https://github.com/LindemannRock/proof-carrying-workflows/compare/v0.21.1...v0.22.0) (2026-12-27)


### Added

* **cli:** back up and recover local implementation history ([80552e4](https://github.com/LindemannRock/proof-carrying-workflows/commit/80552e4f0b4e01aac64e76de89b4134d883c955d))
* **cli:** compare a live Git checkout with a retained snapshot ([d3ef2f1](https://github.com/LindemannRock/proof-carrying-workflows/commit/d3ef2f114f94360d5e7a23e8e3a7ee06ea05286c))
* **cli:** demonstrate dependency invalidation without project setup ([0175504](https://github.com/LindemannRock/proof-carrying-workflows/commit/0175504be1e4c743915d52147c1d7f4361b069fa))
* **cli:** discover configured suite history during project status ([dca0b98](https://github.com/LindemannRock/proof-carrying-workflows/commit/dca0b989ffaac19a2af4731770de8dd6c4e039d4))
* **cli:** discover direct npm and Composer dependencies for scope review ([9824c61](https://github.com/LindemannRock/proof-carrying-workflows/commit/9824c614ff98b4d86596ebbea755690e7d3646c3))
* **cli:** distinguish Git targets from file matches in agent handoffs ([a11f273](https://github.com/LindemannRock/proof-carrying-workflows/commit/a11f2736e9d1f97b3ab665ca08515c01d596a999))
* **cli:** flag dependency scope gaps in status handoffs ([9a47b4f](https://github.com/LindemannRock/proof-carrying-workflows/commit/9a47b4f49833f9a23f38a110b3515bd63e49845f))
* **cli:** guide project setup and review handoffs with Clack ([9d9c2eb](https://github.com/LindemannRock/proof-carrying-workflows/commit/9d9c2eb3a162032dc6850530ac1d11a3b4e252c0))
* **cli:** hold stale run handoffs and conflicting writer assignments ([f78401b](https://github.com/LindemannRock/proof-carrying-workflows/commit/f78401b4510be31b5ceda22877ee6761e005f2ac))
* **cli:** keep guided sessions open with back and cancel navigation ([99fc119](https://github.com/LindemannRock/proof-carrying-workflows/commit/99fc1199ad8585eccb72f1e6624d0f660918b949))
* **cli:** let users try review invalidation in an interactive shop demo ([51947a6](https://github.com/LindemannRock/proof-carrying-workflows/commit/51947a6b8db546977ac363cf359d610d011fd188))
* **cli:** prepare review drafts and compare live checkouts during handoff ([b44f5ee](https://github.com/LindemannRock/proof-carrying-workflows/commit/b44f5ee738fee7edb9ae580faed816ea834fe80c))
* **cli:** preserve implementation intent and progress across local sessions ([047a4e9](https://github.com/LindemannRock/proof-carrying-workflows/commit/047a4e94152d338fe335a61c9de178b7b711f641))
* **cli:** preview and record committed Git observations in suite stores ([90ac60c](https://github.com/LindemannRock/proof-carrying-workflows/commit/90ac60c2e86ba0323a69fb0b8055fa7cc0504529))
* **cli:** register scoped claims from independently reviewed runs ([37f3628](https://github.com/LindemannRock/proof-carrying-workflows/commit/37f3628d8ff9fecfc799809605f09835f7d5c58b))
* **cli:** report recorded claim status and run handoffs ([844a295](https://github.com/LindemannRock/proof-carrying-workflows/commit/844a295a3bd8e48c074ebb438db9cd84b09545b4))
* **cli:** reuse approved requirements across suite checkpoints ([09b52e9](https://github.com/LindemannRock/proof-carrying-workflows/commit/09b52e91fbf29072ea09a61c08653457a70fcdaa))
* **cli:** save and resume scoped local reviews with independent decisions ([3942846](https://github.com/LindemannRock/proof-carrying-workflows/commit/3942846dda6bb57d5e16f91f0ca4f2942deec345))
* **cli:** share scoped reviews between people and agents ([b2c9a42](https://github.com/LindemannRock/proof-carrying-workflows/commit/b2c9a425371d5f594ea10a63fbe8e6d65b182c75))


### Fixed

* **cli:** protect saved requests during interrupted writes ([13c87ec](https://github.com/LindemannRock/proof-carrying-workflows/commit/13c87ec47dbc98e2d6ab26cf9cd42e938fa369f0))

## [0.21.1](https://github.com/LindemannRock/proof-carrying-workflows/compare/v0.21.0...v0.21.1) (2026-12-22)


### Fixed

* **packaging:** include MIT license and align public documentation ([036dfd6](https://github.com/LindemannRock/proof-carrying-workflows/commit/036dfd6ed9ccf386c91da3cad2f3e671020b66d8))

## [0.21.0](https://github.com/LindemannRock/proof-carrying-workflows/compare/v0.20.0...v0.21.0) (2026-12-22)


### Added

* **cli:** prepare @lindemannrock/pcw for npm distribution ([9a399d5](https://github.com/LindemannRock/proof-carrying-workflows/commit/9a399d5e8b8becc49a6f63c6036acff1d0ce5f95))

## 0.20.0 (2026-12-16)


### Added

* add Craft suite-store adapter ([b2d79e4](https://github.com/LindemannRock/proof-carrying-workflows/commit/b2d79e4d1692fec2967958fe53d19757a99dd4bc))
* add multi-target suite store ([4218f48](https://github.com/LindemannRock/proof-carrying-workflows/commit/4218f48784a66cdd80d265291a899aa2afc44f1c))
* add remote anchor custody ([f4d50eb](https://github.com/LindemannRock/proof-carrying-workflows/commit/f4d50eb802311db73fe0c2b1266aedf3d8ec7835))
* add selective checkpoint anchoring ([7f35ddf](https://github.com/LindemannRock/proof-carrying-workflows/commit/7f35ddf22500aca2469261d7a1bf4a486c83c6f7))
* add suite anchor custody ([a305735](https://github.com/LindemannRock/proof-carrying-workflows/commit/a305735cc3c27442de13352e96779cb5e486e634))
* add workflow specification catalog ([9e2e043](https://github.com/LindemannRock/proof-carrying-workflows/commit/9e2e043fd2de42952031112673b845ad8eb9e8ea))
* **adoption:** add readiness contract ([bc3f893](https://github.com/LindemannRock/proof-carrying-workflows/commit/bc3f8930d6e75a003e886168566357a1ea5d7679))
* **audit:** add single-lead batch coordination ([a3f60f8](https://github.com/LindemannRock/proof-carrying-workflows/commit/a3f60f87652a9664d0bfbe67f14e15d0951890b8))
* authenticate suite checkpoints ([5d315bf](https://github.com/LindemannRock/proof-carrying-workflows/commit/5d315bf1783d34ad987038766c74a6be34e3496a))
* **cli:** add verified project-local PCW installation ([b269cfc](https://github.com/LindemannRock/proof-carrying-workflows/commit/b269cfca8eb9d651d761f371933d01915ecaf865))
* define generic audit contract ([76d9423](https://github.com/LindemannRock/proof-carrying-workflows/commit/76d9423435b0747260950c7326a4706486e861a4))
* define generic documentation contract ([0e9c78a](https://github.com/LindemannRock/proof-carrying-workflows/commit/0e9c78a7498718224331dac58d12cbdd64aa82b3))
* define generic localization contract ([73ac0eb](https://github.com/LindemannRock/proof-carrying-workflows/commit/73ac0ebe9a1f6247bd2204a62893e707fac70f3a))
* define generic release contract ([f978714](https://github.com/LindemannRock/proof-carrying-workflows/commit/f978714b2fb7c41aea334a12a51a03651cddfe1b))
* prove isolated Craft quality gates ([cb55d8a](https://github.com/LindemannRock/proof-carrying-workflows/commit/cb55d8ae05ec0d4583c4cbdd1f174867838f3638))
* prove network-none composer ci ([4d43437](https://github.com/LindemannRock/proof-carrying-workflows/commit/4d43437bc3574182e0336ed541033b32850d6eb4))
* **release:** add adopter-declared release-chain reconciliation ([946a366](https://github.com/LindemannRock/proof-carrying-workflows/commit/946a366b584120230a1ca8b5c84bad54659e488c))
* **release:** align compatibility and commit binding ([f213707](https://github.com/LindemannRock/proof-carrying-workflows/commit/f213707cc404a7518a1d5801cbb6edef30964baf))
* **release:** model channel applicability and positioning authority ([6454650](https://github.com/LindemannRock/proof-carrying-workflows/commit/64546509d22e2df3ec1ba13c90deae8341ace2a3))
* **release:** support staged multi-channel publication ([8881ec8](https://github.com/LindemannRock/proof-carrying-workflows/commit/8881ec87badc8346eb96cfbcc080c7f2470190e6))
* **release:** validate candidate since versions ([61065ad](https://github.com/LindemannRock/proof-carrying-workflows/commit/61065ad7a69f58ccf76f22765e4f90db9cfb4945))


### Fixed

* accept empty GitHub repository genesis ([d52b882](https://github.com/LindemannRock/proof-carrying-workflows/commit/d52b882002b05a6ca8ca740b275b463be7a690fa))
* **adoption:** allow owner-authorized queue intake ([7cf7495](https://github.com/LindemannRock/proof-carrying-workflows/commit/7cf7495859b73c0afeb6584ed443ce84a4d83989))
* complete direct Docker pilot ([335f9c5](https://github.com/LindemannRock/proof-carrying-workflows/commit/335f9c53d895c35156e9faab8b2db3e1b519bf79))
* **custody:** prevent receive-side maintenance races during Git publication ([5386ae8](https://github.com/LindemannRock/proof-carrying-workflows/commit/5386ae83b0cc2ee27f07ca2e88536b7fadc6976c))
* **packaging:** preserve executable bin modes ([f10954b](https://github.com/LindemannRock/proof-carrying-workflows/commit/f10954b3fa94838ad2d9c992990364a118a9a562))


### Maintenance

* **release:** request first PCW release ([4b87bd6](https://github.com/LindemannRock/proof-carrying-workflows/commit/4b87bd65f5b146754169f47df2c0d675eecea0ec))
