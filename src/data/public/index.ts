import bbAccounts from './bb-accounts.json' with { type: 'json' }
import bbLives from './bb-lives.json' with { type: 'json' }
import bbProducts from './bb-products.json' with { type: 'json' }
import bb from './bb.json' with { type: 'json' }
import bwAccounts from './bw-accounts.json' with { type: 'json' }
import bwLives from './bw-lives.json' with { type: 'json' }
import bwProducts from './bw-products.json' with { type: 'json' }
import bw from './bw.json' with { type: 'json' }
import byAccounts from './by-accounts.json' with { type: 'json' }
import byLives from './by-lives.json' with { type: 'json' }
import byProducts from './by-products.json' with { type: 'json' }
import by from './by.json' with { type: 'json' }
import heAccounts from './he-accounts.json' with { type: 'json' }
import heLives from './he-lives.json' with { type: 'json' }
import heProducts from './he-products.json' with { type: 'json' }
import he from './he.json' with { type: 'json' }
import mvAccounts from './mv-accounts.json' with { type: 'json' }
import mvLives from './mv-lives.json' with { type: 'json' }
import mvProducts from './mv-products.json' with { type: 'json' }
import mv from './mv.json' with { type: 'json' }
import niAccounts from './ni-accounts.json' with { type: 'json' }
import niLives from './ni-lives.json' with { type: 'json' }
import niProducts from './ni-products.json' with { type: 'json' }
import ni from './ni.json' with { type: 'json' }
import nwAccounts from './nw-accounts.json' with { type: 'json' }
import nwLives from './nw-lives.json' with { type: 'json' }
import nwProducts from './nw-products.json' with { type: 'json' }
import nw from './nw.json' with { type: 'json' }
import rpAccounts from './rp-accounts.json' with { type: 'json' }
import rpLives from './rp-lives.json' with { type: 'json' }
import rpProducts from './rp-products.json' with { type: 'json' }
import rp from './rp.json' with { type: 'json' }
import snAccounts from './sn-accounts.json' with { type: 'json' }
import snLives from './sn-lives.json' with { type: 'json' }
import snProducts from './sn-products.json' with { type: 'json' }
import sn from './sn.json' with { type: 'json' }
import stAccounts from './st-accounts.json' with { type: 'json' }
import stLives from './st-lives.json' with { type: 'json' }
import stProducts from './st-products.json' with { type: 'json' }
import st from './st.json' with { type: 'json' }

/** Rules, chart of accounts, product frame and life table of every state. */
export const files = [
  [nw, nwAccounts, nwProducts, nwLives],
  [ni, niAccounts, niProducts, niLives],
  [bb, bbAccounts, bbProducts, bbLives],
  [by, byAccounts, byProducts, byLives],
  [sn, snAccounts, snProducts, snLives],
  [bw, bwAccounts, bwProducts, bwLives],
  [he, heAccounts, heProducts, heLives],
  [rp, rpAccounts, rpProducts, rpLives],
  [mv, mvAccounts, mvProducts, mvLives],
  [st, stAccounts, stProducts, stLives],
] as const
