// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721URIStorage} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/// @notice ERC-721 gladiators with bounded base stats and owner-authorized results.
contract GladiatorNFT is ERC721URIStorage, Ownable, Pausable {
    uint256 private _nextTokenId;
    uint16 public constant MAX_STAT_TOTAL = 100;

    struct Stats {
        uint16 strength;
        uint16 defense;
        uint16 agility;
        uint16 intelligence;
        uint32 wins;
        uint32 losses;
    }

    mapping(uint256 => Stats) public gladiatorStats;
    mapping(address => bool) public arenaControllers;

    event GladiatorMinted(uint256 indexed tokenId, address indexed owner, string tokenURI);
    event StatsUpdated(uint256 indexed tokenId, uint32 wins, uint32 losses);
    event ArenaControllerUpdated(address indexed controller, bool enabled);
    event MintPaused(address indexed account);
    event MintUnpaused(address indexed account);

    modifier onlyArena() {
        require(msg.sender == owner() || arenaControllers[msg.sender], "NFT: not arena");
        _;
    }

    constructor() ERC721("Gladiator.AI Token", "GLAD") Ownable(msg.sender) {}

    function setArenaController(address controller, bool enabled) external onlyOwner {
        require(controller != address(0), "NFT: zero controller");
        arenaControllers[controller] = enabled;
        emit ArenaControllerUpdated(controller, enabled);
    }

    function mintGladiator(string calldata metadataURI, uint16 str, uint16 def, uint16 agi, uint16 intel)
        external
        whenNotPaused
        returns (uint256 tokenId)
    {
        require(uint256(str) + def + agi + intel <= MAX_STAT_TOTAL, "NFT: stats exceed limit");
        tokenId = ++_nextTokenId;
        _safeMint(msg.sender, tokenId);
        _setTokenURI(tokenId, metadataURI);
        gladiatorStats[tokenId] = Stats(str, def, agi, intel, 0, 0);
        emit GladiatorMinted(tokenId, msg.sender, metadataURI);
    }

    function pause() external onlyOwner {
        _pause();
        emit MintPaused(msg.sender);
    }

    function unpause() external onlyOwner {
        _unpause();
        emit MintUnpaused(msg.sender);
    }

    function recordMatchResult(uint256 tokenId, bool winner) external onlyArena {
        require(_ownerOf(tokenId) != address(0), "NFT: nonexistent token");
        if (winner) gladiatorStats[tokenId].wins++;
        else gladiatorStats[tokenId].losses++;
        emit StatsUpdated(tokenId, gladiatorStats[tokenId].wins, gladiatorStats[tokenId].losses);
    }

    function updateTokenURI(uint256 tokenId, string calldata metadataURI) external onlyOwner {
        require(_ownerOf(tokenId) != address(0), "NFT: nonexistent token");
        _setTokenURI(tokenId, metadataURI);
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC721URIStorage) returns (bool) {
        return super.supportsInterface(interfaceId);
    }
}
