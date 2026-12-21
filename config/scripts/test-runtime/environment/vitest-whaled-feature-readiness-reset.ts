// A startWhaled test that fails partway must not leave latches closed: later tests in the worker would wait 10 s.
import { afterEach } from 'vitest'
import { _resetWhaledFeatureReadinessForTests } from '../../../../src/main/runtime/rpc/startup/whaled-readiness'

afterEach(() => {
  _resetWhaledFeatureReadinessForTests()
})
